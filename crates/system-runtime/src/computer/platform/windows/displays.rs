use super::*;
use std::ffi::c_void;
#[repr(C)]
#[derive(Default)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}
#[repr(C)]
struct MonitorInfo {
    size: u32,
    monitor: Rect,
    work: Rect,
    flags: u32,
    device: [u16; 32],
}
#[link(name = "user32")]
extern "system" {
    fn EnumDisplayMonitors(
        dc: *mut c_void,
        clip: *const Rect,
        callback: unsafe extern "system" fn(*mut c_void, *mut c_void, *mut Rect, isize) -> i32,
        data: isize,
    ) -> i32;
    fn GetMonitorInfoW(monitor: *mut c_void, info: *mut MonitorInfo) -> i32;
    fn SetThreadDpiAwarenessContext(context: isize) -> isize;
}
struct Enumeration {
    displays: Vec<Display>,
    failed: bool,
}
unsafe extern "system" fn collect(
    monitor: *mut c_void,
    _: *mut c_void,
    _: *mut Rect,
    data: isize,
) -> i32 {
    let state = &mut *(data as *mut Enumeration);
    let mut info: MonitorInfo = std::mem::zeroed();
    info.size = std::mem::size_of::<MonitorInfo>() as u32;
    if GetMonitorInfoW(monitor, &mut info) == 0 {
        state.failed = true;
        return 0;
    }
    let r = info.monitor;
    let width = f64::from(r.right) - f64::from(r.left);
    let height = f64::from(r.bottom) - f64::from(r.top);
    if width <= 0. || height <= 0. {
        state.failed = true;
        return 0;
    }
    let end = info.device.iter().position(|c| *c == 0).unwrap_or(32);
    state.displays.push(Display {
        id: String::from_utf16_lossy(&info.device[..end]),
        primary: info.flags & 1 != 0,
        geometry: Geometry {
            x: r.left as f64,
            y: r.top as f64,
            width,
            height,
        },
        pixel_width: width as u32,
        pixel_height: height as u32,
    });
    1
}
pub fn displays() -> Result<Vec<Display>, OpError> {
    let mut state = Enumeration {
        displays: vec![],
        failed: false,
    };
    unsafe {
        // All capture and input coordinates on this worker use physical pixels.
        if SetThreadDpiAwarenessContext(-4) == 0 {
            return Err(error(
                "display_unavailable",
                "Cannot establish per-monitor DPI awareness",
            ));
        }
        if EnumDisplayMonitors(
            std::ptr::null_mut(),
            std::ptr::null(),
            collect,
            &mut state as *mut _ as isize,
        ) == 0
            || state.failed
        {
            return Err(error("display_unavailable", "Cannot enumerate monitors"));
        }
    }
    Ok(state.displays)
}
