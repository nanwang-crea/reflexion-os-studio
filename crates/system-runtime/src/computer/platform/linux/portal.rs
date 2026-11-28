use super::super::{check_cancel, error, Geometry, OpError};
use super::{
    api::Api,
    bus::{self, Bus, SignalState, BUS, PATH, RD, SC},
    variant::{object_path, Variant},
};
use std::{
    ffi::CString,
    os::fd::{FromRawFd, OwnedFd},
    ptr,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};
pub struct Session {
    pub bus: Bus,
    pub path: CString,
    pub node: u32,
    pub serial: Option<u64>,
    pub geometry: Geometry,
    pub fd: Option<OwnedFd>,
    pub pixel_size: Option<(u32, u32)>,
    closed: Arc<AtomicBool>,
    subscription: u32,
}
impl Session {
    pub fn start(cancel: &AtomicBool) -> Result<Self, OpError> {
        let api = Api::get()?;
        let bus = Bus::new(api)?;
        let _context = bus.enter()?;
        let session_token = bus::token();
        // Predict the session path so a lost/timed-out CreateSession reply is
        // still cleaned up. Portal implementations follow the token convention.
        let name = unsafe { (api.gio.g_dbus_connection_get_unique_name)(bus.raw) };
        if name.is_null() {
            return Err(error("portal_disconnected", "Session bus disconnected"));
        }
        let sender = unsafe { std::ffi::CStr::from_ptr(name) }
            .to_string_lossy()
            .trim_start_matches(':')
            .replace('.', "_");
        let path = CString::new(format!(
            "/org/freedesktop/portal/desktop/session/{sender}/{session_token}"
        ))
        .unwrap();
        let mut session = Self {
            bus,
            path,
            node: 0,
            serial: None,
            geometry: Geometry {
                x: 0.,
                y: 0.,
                width: 0.,
                height: 0.,
            },
            fd: None,
            pixel_size: None,
            closed: Arc::new(AtomicBool::new(false)),
            subscription: 0,
        };
        let created = session.bus.request(
            RD,
            c"CreateSession",
            "",
            &format!(", 'session_handle_token': <'{session_token}'>"),
            cancel,
        )?;
        let path = created.lookup(c"session_handle", c"s")?.string()?;
        object_path(&path)?;
        session.path = CString::new(path).unwrap();
        session.subscription = session.bus.subscribe(
            c"org.freedesktop.portal.Session",
            c"Closed",
            &session.path,
            SignalState::Closed(session.closed.clone()),
        );
        let prefix = format!("{}, ", session.path_argument()?);
        session.bus.request(
            RD,
            c"SelectDevices",
            &prefix,
            ", 'types': <uint32 3>",
            cancel,
        )?;
        session.bus.request(
            SC,
            c"SelectSources",
            &prefix,
            ", 'types': <uint32 1>, 'multiple': <false>, 'cursor_mode': <uint32 1>",
            cancel,
        )?;
        let result = session
            .bus
            .request(RD, c"Start", &format!("{prefix}'', "), "", cancel)?;
        if result.lookup(c"devices", c"u")?.uint()? & 3 != 3 {
            return Err(error(
                "portal_devices_unavailable",
                "Portal did not authorize both keyboard and pointer",
            ));
        }
        let streams = result.lookup(c"streams", c"a(ua{sv})")?;
        if streams.len() != 1 {
            return Err(error(
                "portal_devices_unavailable",
                "Select exactly one display",
            ));
        }
        let stream = streams.child(0)?;
        session.node = stream.child(0)?.uint()?;
        let props = stream.child(1)?;
        session.serial = props
            .lookup(c"pipewire-serial", c"t")
            .ok()
            .and_then(|v| v.uint64().ok());
        let size = props
            .lookup(c"logical_size", c"(ii)")
            .or_else(|_| props.lookup(c"size", c"(ii)"))?;
        let (width, height) = (size.child(0)?.int()?, size.child(1)?.int()?);
        if width <= 0 || height <= 0 {
            return Err(error(
                "portal_coordinate_mapping_unavailable",
                "Missing logical stream size",
            ));
        }
        session.geometry.width = width as f64;
        session.geometry.height = height as f64;
        session.check(cancel)?;
        Ok(session)
    }
    pub fn path_argument(&self) -> Result<String, OpError> {
        object_path(&self.path.to_string_lossy())
    }
    pub fn check(&self, cancel: &AtomicBool) -> Result<(), OpError> {
        check_cancel(cancel)?;
        self.bus.pump();
        if self.closed.load(Ordering::Acquire) {
            Err(error(
                "portal_session_closed",
                "System sharing session closed",
            ))
        } else {
            Ok(())
        }
    }
    pub fn open_remote(&mut self) -> Result<(), OpError> {
        let api = self.bus.api;
        let args = Variant::parse(api, &format!("({}, @a{{sv}} {{}})", self.path_argument()?))?;
        let mut fds = ptr::null_mut();
        let mut err = ptr::null_mut();
        let raw = unsafe {
            (api.gio.g_dbus_connection_call_with_unix_fd_list_sync)(
                self.bus.raw,
                BUS.as_ptr(),
                PATH.as_ptr(),
                SC.as_ptr(),
                c"OpenPipeWireRemote".as_ptr(),
                args.raw,
                c"(h)".as_ptr(),
                0,
                2000,
                ptr::null_mut(),
                &mut fds,
                ptr::null_mut(),
                &mut err,
            )
        };
        api.clear_error(err);
        let result = (|| {
            let reply = Variant::owned(raw, api)?;
            reply.require(c"(h)")?;
            if fds.is_null() {
                return Err(error(
                    "portal_protocol_error",
                    "Missing PipeWire descriptor",
                ));
            }
            let mut err = ptr::null_mut();
            let fd =
                unsafe { (api.gio.g_unix_fd_list_get)(fds, reply.child(0)?.handle()?, &mut err) };
            api.clear_error(err);
            if fd < 0 {
                return Err(error(
                    "portal_protocol_error",
                    "Invalid PipeWire descriptor",
                ));
            }
            self.fd = Some(unsafe { OwnedFd::from_raw_fd(fd) });
            Ok(())
        })();
        if !fds.is_null() {
            unsafe { (api.object.g_object_unref)(fds) };
        }
        result
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        if let Ok(_context) = self.bus.enter() {
            let _ = self.bus.call(
                c"org.freedesktop.portal.Session",
                c"Close",
                "()",
                &self.path,
            );
            if self.subscription != 0 {
                self.bus.unsubscribe(self.subscription);
            }
        }
    }
}
