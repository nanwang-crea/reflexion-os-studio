//! Native RemoteDesktop/ScreenCast Portal + PipeWire backend for X11/Wayland.
//! No helper process or language runtime. System libraries load on first use.
use super::*;
use std::sync::{Mutex, OnceLock};
mod api;
mod bus;
mod capture;
mod input;
#[cfg(test)]
mod input_tests;
mod mapping;
mod portal;
#[cfg(test)]
mod tests;
mod variant;
pub const NAME: &str = "linux-portal";
fn session() -> &'static Mutex<Option<portal::Session>> {
    static SESSION: OnceLock<Mutex<Option<portal::Session>>> = OnceLock::new();
    SESSION.get_or_init(|| Mutex::new(None))
}
fn with_session<T>(
    cancel: &AtomicBool,
    action: impl FnOnce(&mut portal::Session) -> Result<T, OpError>,
) -> Result<T, OpError> {
    let mut guard = session()
        .lock()
        .map_err(|_| error("computer_unavailable", "Portal state unavailable"))?;
    check_cancel(cancel)?;
    if guard.is_none() {
        *guard = Some(portal::Session::start(cancel)?);
    }
    let session = guard.as_mut().unwrap();
    let result = (|| {
        let _context = session.bus.enter()?;
        session.check(cancel)?;
        action(session)
    })();
    if result.is_err() {
        *guard = None;
    }
    result
}
pub fn capture(cancel: &AtomicBool) -> Result<Capture, OpError> {
    with_session(cancel, |session| session.capture(cancel))
}
pub fn geometry() -> Result<Geometry, OpError> {
    session()
        .lock()
        .ok()
        .and_then(|session| session.as_ref().map(|s| s.geometry.clone()))
        .ok_or_else(|| {
            error(
                "stale_observation",
                "Observe an authorized Portal stream first",
            )
        })
}
pub fn execute(
    action: &Action,
    _geometry: &Geometry,
    width: u32,
    height: u32,
    cancel: &AtomicBool,
) -> Result<(), OpError> {
    with_session(cancel, |session| {
        session.execute(action, width, height, cancel)
    })
}
pub fn release() {
    if let Ok(mut session) = session().lock() {
        *session = None;
    }
}

mod capabilities;
#[cfg(target_os = "linux")]
pub use capabilities::{active_window, focus, status, window_geometry, windows};
