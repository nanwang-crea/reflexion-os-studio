use super::*;
use std::ffi::c_void;
type Handle = *mut c_void;
#[link(name = "user32")]
extern "system" {
    fn EnumWindows(callback: unsafe extern "system" fn(Handle, isize) -> i32, data: isize) -> i32;
    fn IsWindowVisible(window: Handle) -> i32;
    fn GetWindowTextW(window: Handle, text: *mut u16, max: i32) -> i32;
    fn GetWindowThreadProcessId(window: Handle, pid: *mut u32) -> u32;
    fn GetForegroundWindow() -> Handle;
    fn SetForegroundWindow(window: Handle) -> i32;
    fn OpenInputDesktop(flags: u32, inherit: i32, access: u32) -> Handle;
    fn CloseDesktop(desktop: Handle) -> i32;
}
fn identity(window: Handle) -> String {
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(window, &mut pid) };
    format!("win-{pid}-{}", window as usize)
}
struct Listing<'a> {
    windows: Vec<WindowInfo>,
    cancel: &'a AtomicBool,
}
unsafe extern "system" fn collect(window: Handle, data: isize) -> i32 {
    let listing = &mut *(data as *mut Listing);
    if listing.cancel.load(Ordering::Acquire) || listing.windows.len() >= 256 {
        return 0;
    }
    if IsWindowVisible(window) == 0 {
        return 1;
    }
    let mut title = [0u16; 513];
    let length = GetWindowTextW(window, title.as_mut_ptr(), 513);
    if length <= 0 {
        return 1;
    }
    let mut pid = 0;
    GetWindowThreadProcessId(window, &mut pid);
    listing.windows.push(WindowInfo {
        id: identity(window),
        application: application_name(pid),
        title: String::from_utf16_lossy(&title[..length as usize]),
    });
    1
}
pub fn windows(cancel: &AtomicBool) -> Result<Vec<WindowInfo>, OpError> {
    let mut listing = Listing {
        windows: vec![],
        cancel,
    };
    let result = unsafe { EnumWindows(collect, &mut listing as *mut Listing as isize) };
    check_cancel(cancel)?;
    if result == 0 && listing.windows.len() < 256 {
        return Err(error(
            "window_unavailable",
            "Cannot enumerate interactive windows",
        ));
    }
    Ok(listing.windows)
}
pub fn active_window() -> Result<Option<String>, OpError> {
    let window = unsafe { GetForegroundWindow() };
    Ok((!window.is_null()).then(|| identity(window)))
}
pub fn focus(id: &str, cancel: &AtomicBool) -> Result<(), OpError> {
    if !windows(cancel)?.iter().any(|window| window.id == id) {
        return Err(error(
            "window_unavailable",
            "Window closed or identity changed; list windows again",
        ));
    }
    let address = id
        .rsplit('-')
        .next()
        .and_then(|value| value.parse::<usize>().ok())
        .ok_or_else(|| error("invalid_request", "Invalid window ID"))?;
    let window = address as Handle;
    check_cancel(cancel)?;
    if identity(window) != id || unsafe { SetForegroundWindow(window) } == 0 {
        return Err(error(
            "window_focus_denied",
            "Windows refused foreground activation; select the window manually",
        ));
    }
    for _ in 0..20 {
        check_cancel(cancel)?;
        if active_window()?.as_deref() == Some(id) {
            return Ok(());
        }
        pause(25, cancel)?;
    }
    Err(error(
        "window_focus_denied",
        "Target did not become foreground",
    ))
}
pub fn status() -> serde_json::Value {
    let desktop = unsafe { OpenInputDesktop(0, 0, 1) };
    let available = !desktop.is_null();
    if available {
        unsafe { CloseDesktop(desktop) };
    }
    status_report(vec![check("interactive-desktop",if available{"available"}else{"missing"},"An unlocked interactive desktop is required"),check("target-integrity","unknown","UIPI and secure desktops can reject input; target-specific checks occur during execution")],true)
}

#[link(name = "kernel32")]
extern "system" {
    fn OpenProcess(access: u32, inherit: i32, pid: u32) -> Handle;
    fn QueryFullProcessImageNameW(
        process: Handle,
        flags: u32,
        name: *mut u16,
        size: *mut u32,
    ) -> i32;
    fn CloseHandle(handle: Handle) -> i32;
}
fn application_name(pid: u32) -> String {
    let process = unsafe { OpenProcess(0x1000, 0, pid) };
    if process.is_null() {
        return format!("PID {pid}");
    }
    let mut name = [0u16; 1024];
    let mut length = name.len() as u32;
    let ok = unsafe { QueryFullProcessImageNameW(process, 0, name.as_mut_ptr(), &mut length) };
    unsafe { CloseHandle(process) };
    if ok == 0 {
        return format!("PID {pid}");
    }
    let path = String::from_utf16_lossy(&name[..length as usize]);
    std::path::Path::new(&path)
        .file_name()
        .map(|name| name.to_string_lossy().chars().take(256).collect())
        .unwrap_or_else(|| format!("PID {pid}"))
}

#[repr(C)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}
#[link(name = "user32")]
extern "system" {
    fn GetWindowRect(window: Handle, rect: *mut Rect) -> i32;
    fn SetThreadDpiAwarenessContext(context: isize) -> isize;
}
pub fn window_geometry(id: &str) -> Result<Geometry, OpError> {
    let address = id
        .rsplit('-')
        .next()
        .and_then(|value| value.parse::<usize>().ok())
        .ok_or_else(|| error("invalid_request", "Invalid window ID"))?;
    let window = address as Handle;
    if identity(window) != id {
        return Err(error("window_unavailable", "Window identity changed"));
    }
    let mut rect = Rect {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    unsafe {
        SetThreadDpiAwarenessContext(-4);
    }
    if unsafe { GetWindowRect(window, &mut rect) } == 0 {
        return Err(error("window_unavailable", "Window bounds unavailable"));
    }
    Ok(Geometry {
        x: rect.left as f64,
        y: rect.top as f64,
        width: (i64::from(rect.right) - i64::from(rect.left)) as f64,
        height: (i64::from(rect.bottom) - i64::from(rect.top)) as f64,
    })
}
