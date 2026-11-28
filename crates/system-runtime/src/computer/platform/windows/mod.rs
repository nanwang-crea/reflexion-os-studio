use super::*;
mod capture;
mod input;
pub use capture::{capture, geometry};
pub use input::execute;
pub const NAME: &str = "windows";
pub fn release() {}

mod windows;
pub use windows::{active_window, focus, status, window_geometry, windows};
