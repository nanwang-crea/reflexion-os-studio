use super::*;
use super::{
    api::Api,
    bus::{Bus, PATH},
};
use std::ptr;
pub fn windows(_cancel: &AtomicBool) -> Result<Vec<WindowInfo>, OpError> {
    Err(error("window_control_unsupported","Desktop Portal does not enumerate application windows; select the shared display and target manually"))
}
pub fn active_window() -> Result<Option<String>, OpError> {
    Err(error(
        "window_control_unsupported",
        "Portal cannot verify the foreground application",
    ))
}
pub fn focus(_id: &str, _cancel: &AtomicBool) -> Result<(), OpError> {
    Err(error(
        "window_control_unsupported",
        "Portal cannot activate application windows; switch manually",
    ))
}
pub fn status() -> serde_json::Value {
    let mut checks=vec![check("window-control","unsupported","Portal does not expose window enumeration, activation or foreground identity; shared-screen input remains available")];
    let api = match Api::get() {
        Ok(api) => api,
        Err(_) => {
            checks.push(check(
                "native-libraries",
                "missing",
                "Install GLib/GIO, GStreamer and gstapp",
            ));
            return status_report(checks, false);
        }
    };
    checks.push(check(
        "native-libraries",
        "available",
        "Native desktop libraries loaded",
    ));
    let mut err = ptr::null_mut();
    let initialized =
        unsafe { (api.gst.gst_init_check)(ptr::null_mut(), ptr::null_mut(), &mut err) };
    api.clear_error(err);
    if initialized == 0 {
        checks.push(check(
            "gstreamer",
            "missing",
            "GStreamer initialization failed",
        ));
    } else {
        for name in [c"pipewiresrc", c"videoconvert", c"pngenc", c"appsink"] {
            let factory = unsafe { (api.gst.gst_element_factory_find)(name.as_ptr()) };
            checks.push(check(
                &name.to_string_lossy(),
                if factory.is_null() {
                    "missing"
                } else {
                    "available"
                },
                "Required single-frame capture plugin",
            ));
            if !factory.is_null() {
                unsafe { (api.gst.gst_object_unref)(factory) };
            }
        }
    }
    let portal = (|| {
        let bus = Bus::new(api)?;
        let _context = bus.enter()?;
        for (interface, property, mask) in [
            (
                "org.freedesktop.portal.RemoteDesktop",
                c"AvailableDeviceTypes",
                3,
            ),
            (
                "org.freedesktop.portal.ScreenCast",
                c"AvailableSourceTypes",
                1,
            ),
        ] {
            let result = bus.call(
                c"org.freedesktop.DBus.Properties",
                c"GetAll",
                &format!("('{interface}',)"),
                PATH,
            )?;
            result.require(c"(a{sv})")?;
            let flags = result.child(0)?.lookup(property, c"u")?.uint()?;
            checks.push(check(
                interface,
                if flags & mask == mask {
                    "available"
                } else {
                    "missing"
                },
                "Requires keyboard + pointer and monitor sharing support",
            ));
        }
        Ok::<(), OpError>(())
    })();
    if portal.is_err() {
        checks.push(check("desktop-portal","missing","Session D-Bus or required Portal interfaces unavailable; install the GNOME/KDE desktop backend"));
    }
    checks.push(check(
        "sharing-permission",
        "unknown",
        "System sharing consent is requested only by computer.observe, never by this diagnostic",
    ));
    status_report(checks, false)
}

pub fn window_geometry(_id: &str) -> Result<Geometry, OpError> {
    Err(error(
        "window_control_unsupported",
        "Portal does not expose application window geometry",
    ))
}
