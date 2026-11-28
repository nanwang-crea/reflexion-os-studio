use super::*;
mod capture;
mod input;
pub use capture::{capture, geometry};
pub use input::execute;
pub const NAME: &str = "windows";
pub fn release() {}
