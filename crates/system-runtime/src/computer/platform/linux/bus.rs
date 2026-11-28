use super::super::{check_cancel, error, OpError};
use super::{
    api::{Api, Ptr, Str},
    variant::Variant,
};
use std::{
    ffi::{CStr, CString},
    ptr,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
pub const BUS: &CStr = c"org.freedesktop.portal.Desktop";
pub const PATH: &CStr = c"/org/freedesktop/portal/desktop";
pub const RD: &CStr = c"org.freedesktop.portal.RemoteDesktop";
pub const SC: &CStr = c"org.freedesktop.portal.ScreenCast";
pub struct Bus {
    pub api: &'static Api,
    pub raw: Ptr,
    context: Ptr,
}
// All access is serialized by the backend mutex. Every operation acquires the
// private GMainContext; no context is left attached to a thread between calls.
unsafe impl Send for Bus {}
pub struct Context {
    api: &'static Api,
    raw: Ptr,
}
impl Drop for Context {
    fn drop(&mut self) {
        unsafe {
            (self.api.glib.g_main_context_pop_thread_default)(self.raw);
            (self.api.glib.g_main_context_release)(self.raw);
            (self.api.glib.g_main_context_unref)(self.raw);
        }
    }
}
impl Bus {
    pub fn new(api: &'static Api) -> Result<Self, OpError> {
        let mut err = ptr::null_mut();
        let raw = unsafe { (api.gio.g_bus_get_sync)(2, ptr::null_mut(), &mut err) };
        api.clear_error(err);
        if raw.is_null() {
            return Err(error(
                "portal_backend_unavailable",
                "Session D-Bus unavailable",
            ));
        }
        Ok(Self {
            api,
            raw,
            context: unsafe { (api.glib.g_main_context_new)() },
        })
    }
    pub fn enter(&self) -> Result<Context, OpError> {
        unsafe {
            if (self.api.glib.g_main_context_acquire)(self.context) == 0 {
                return Err(error("computer_busy", "Portal context busy"));
            }
            (self.api.glib.g_main_context_push_thread_default)(self.context);
        }
        Ok(Context {
            api: self.api,
            raw: unsafe { (self.api.glib.g_main_context_ref)(self.context) },
        })
    }
    pub fn pump(&self) {
        for _ in 0..64 {
            if unsafe { (self.api.glib.g_main_context_iteration)(self.context, 0) } == 0 {
                break;
            }
        }
    }
    pub fn call(
        &self,
        interface: &CStr,
        method: &CStr,
        args: &str,
        path: &CStr,
    ) -> Result<Variant, OpError> {
        let args = Variant::parse(self.api, args)?;
        let mut err = ptr::null_mut();
        let raw = unsafe {
            (self.api.gio.g_dbus_connection_call_sync)(
                self.raw,
                BUS.as_ptr(),
                path.as_ptr(),
                interface.as_ptr(),
                method.as_ptr(),
                args.raw,
                ptr::null(),
                0,
                2000,
                ptr::null_mut(),
                &mut err,
            )
        };
        self.api.clear_error(err);
        Variant::owned(raw, self.api)
    }
    pub fn subscribe(
        &self,
        interface: &CStr,
        signal: &CStr,
        path: &CStr,
        state: SignalState,
    ) -> u32 {
        unsafe {
            (self.api.gio.g_dbus_connection_signal_subscribe)(
                self.raw,
                BUS.as_ptr(),
                interface.as_ptr(),
                signal.as_ptr(),
                path.as_ptr(),
                ptr::null(),
                0,
                on_signal,
                Box::into_raw(Box::new((self.api, state))).cast(),
                destroy_signal,
            )
        }
    }
    pub fn unsubscribe(&self, id: u32) {
        unsafe { (self.api.gio.g_dbus_connection_signal_unsubscribe)(self.raw, id) };
        self.pump();
    }
    pub fn request(
        &self,
        interface: &CStr,
        method: &CStr,
        prefix: &str,
        options: &str,
        cancel: &AtomicBool,
    ) -> Result<Variant, OpError> {
        check_cancel(cancel)?;
        let token = token();
        let sender = unsafe { (self.api.gio.g_dbus_connection_get_unique_name)(self.raw) };
        if sender.is_null() {
            return Err(error("portal_disconnected", "Session bus disconnected"));
        }
        let sender = unsafe { CStr::from_ptr(sender) }
            .to_string_lossy()
            .trim_start_matches(':')
            .replace('.', "_");
        let path = CString::new(format!(
            "/org/freedesktop/portal/desktop/request/{sender}/{token}"
        ))
        .unwrap();
        let response = Arc::new(Mutex::new(None));
        let id = self.subscribe(
            c"org.freedesktop.portal.Request",
            c"Response",
            &path,
            SignalState::Response(response.clone()),
        );
        let result = (|| {
            let args = format!("({prefix}{{'handle_token': <'{token}'>{options}}},)");
            let reply = self.call(interface, method, &args, PATH)?;
            reply.require(c"(o)")?;
            if reply.child(0)?.string()?.as_bytes() != path.as_bytes() {
                return Err(error(
                    "portal_protocol_error",
                    "Unexpected Portal request path",
                ));
            }
            let deadline = Instant::now() + Duration::from_secs(110);
            loop {
                check_cancel(cancel)?;
                self.pump();
                if let Some(value) = response.lock().ok().and_then(|mut value| value.take()) {
                    value.require(c"(ua{sv})")?;
                    if value.child(0)?.uint()? != 0 {
                        return Err(error(
                            "portal_permission_denied",
                            "System sharing permission denied",
                        ));
                    }
                    return value.child(1);
                }
                if Instant::now() >= deadline {
                    return Err(error("portal_timeout", "System sharing request timed out"));
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        })();
        if result.is_err() {
            let _ = self.call(c"org.freedesktop.portal.Request", c"Close", "()", &path);
        }
        self.unsubscribe(id);
        result
    }
}
impl Drop for Bus {
    fn drop(&mut self) {
        unsafe {
            (self.api.object.g_object_unref)(self.raw);
            (self.api.glib.g_main_context_unref)(self.context);
        }
    }
}
pub enum SignalState {
    Response(Arc<Mutex<Option<Variant>>>),
    Closed(Arc<AtomicBool>),
}
unsafe extern "C" fn on_signal(_: Ptr, _: Str, _: Str, _: Str, _: Str, params: Ptr, data: Ptr) {
    let (api, state) = &*data.cast::<(&'static Api, SignalState)>();
    match state {
        SignalState::Closed(closed) => closed.store(true, Ordering::Release),
        SignalState::Response(result) => {
            if let Ok(mut result) = result.lock() {
                if result.is_none() {
                    *result = Variant::owned((api.glib.g_variant_ref)(params), api).ok();
                }
            }
        }
    }
}
unsafe extern "C" fn destroy_signal(data: Ptr) {
    drop(Box::from_raw(data.cast::<(&'static Api, SignalState)>()));
}
pub fn token() -> String {
    static SEQUENCE: AtomicU64 = AtomicU64::new(0);
    format!(
        "reflexion_{}_{}",
        std::process::id(),
        SEQUENCE.fetch_add(1, Ordering::Relaxed)
    )
}
