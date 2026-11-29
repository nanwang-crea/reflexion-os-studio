use super::*;
mod capture;
mod input;
pub use capture::capture_on_display;
mod displays;
pub use displays::displays;
pub use input::execute;
pub const NAME: &str = "windows";
pub fn release() {}

mod windows;
pub use windows::{active_window, focus, status, window_geometry, windows};
