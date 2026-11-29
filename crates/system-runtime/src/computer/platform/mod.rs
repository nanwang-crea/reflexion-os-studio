use crate::protocol::OpError;
use image::RgbaImage;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};

mod displays;
pub use displays::*;
mod capabilities;
#[cfg(any(target_os = "windows", test))]
mod input_cleanup;
pub use capabilities::*;
mod gestures;
pub use gestures::*;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub use macos::*;
#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
pub use windows::*;
#[cfg(any(target_os = "linux", all(test, target_os = "macos")))]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
mod linux;
#[cfg(target_os = "linux")]
pub use linux::*;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Geometry {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}
#[cfg(any(not(target_os = "linux"), test))]
pub fn screen_point(g: &Geometry, x: u32, y: u32, width: u32, height: u32) -> (f64, f64) {
    (
        g.x + f64::from(x) * g.width / f64::from(width),
        g.y + f64::from(y) * g.height / f64::from(height),
    )
}
pub struct Capture {
    pub image: RgbaImage,
    pub geometry: Geometry,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
pub enum Action {
    Click {
        x: u32,
        y: u32,
        button: String,
    },
    Doubleclick {
        x: u32,
        y: u32,
        button: String,
    },
    Drag {
        x: u32,
        y: u32,
        #[serde(rename = "toX")]
        to_x: u32,
        #[serde(rename = "toY")]
        to_y: u32,
        #[serde(rename = "durationMs")]
        duration_ms: u64,
    },
    Move {
        x: u32,
        y: u32,
    },
    Scroll {
        delta: i32,
    },
    Type {
        text: String,
    },
    Key {
        key: String,
        modifiers: Vec<String>,
    },
}
pub fn error(code: &'static str, message: &str) -> OpError {
    OpError::new(code, message.into())
}
pub fn check_cancel(cancel: &AtomicBool) -> Result<(), OpError> {
    if cancel.load(Ordering::Acquire) {
        Err(error("cancelled", "Desktop operation cancelled"))
    } else {
        Ok(())
    }
}
pub fn dimensions(width: u32, height: u32) -> Result<(), OpError> {
    if width == 0
        || height == 0
        || width > 8192
        || height > 8192
        || u64::from(width) * u64::from(height) > 20_000_000
    {
        Err(error(
            "capture_too_large",
            "Selected display must be at most 8192 pixels per edge / 20 megapixels",
        ))
    } else {
        Ok(())
    }
}
pub fn validate(action: &Action, width: u32, height: u32) -> Result<(), OpError> {
    match action {
        Action::Click { x, y, button } | Action::Doubleclick { x, y, button }
            if *x < width && *y < height && ["left", "right"].contains(&button.as_str()) =>
        {
            Ok(())
        }
        Action::Drag {
            x,
            y,
            to_x,
            to_y,
            duration_ms,
        } if *x < width
            && *y < height
            && *to_x < width
            && *to_y < height
            && (100..=2000).contains(duration_ms) =>
        {
            Ok(())
        }
        Action::Move { x, y } if *x < width && *y < height => Ok(()),
        Action::Scroll { delta } if (-20..=20).contains(delta) => Ok(()),
        Action::Type { text }
            if !text.is_empty() && text.encode_utf16().count() <= 500 && !text.contains('\0') =>
        {
            Ok(())
        }
        Action::Key { key, modifiers }
            if KEYS.contains(&key.as_str())
                && modifiers.len() <= 4
                && modifiers
                    .iter()
                    .all(|m| ["Control", "Alt", "Shift", "Meta"].contains(&m.as_str())) =>
        {
            Ok(())
        }
        _ => Err(error(
            "invalid_request",
            "Invalid desktop action or coordinates outside screenshot",
        )),
    }
}
pub const KEYS: &[&str] = &[
    "Enter",
    "Tab",
    "Escape",
    "Backspace",
    "Delete",
    "Space",
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "Home",
    "End",
    "PageUp",
    "PageDown",
    "a",
    "c",
    "v",
    "x",
    "z",
    "s",
    "f",
    "l",
    "n",
    "t",
    "w",
];
