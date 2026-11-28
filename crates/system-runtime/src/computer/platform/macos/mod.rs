mod accessibility;
mod gestures;
mod windows;
use super::*;
use core_graphics::{
    color_space::CGColorSpace,
    context::CGContext,
    display::CGDisplay,
    event::{
        CGEvent, CGEventFlags, CGEventTapLocation, CGEventType, CGMouseButton, ScrollEventUnit,
    },
    event_source::{CGEventSource, CGEventSourceStateID},
    geometry::{CGPoint, CGRect, CGSize},
};
pub use windows::{active_window, focus, status, window_geometry, windows};
pub const NAME: &str = "macos";
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn CGPreflightPostEventAccess() -> bool;
}
pub fn geometry() -> Result<Geometry, OpError> {
    let b = CGDisplay::main().bounds();
    Ok(Geometry {
        x: b.origin.x,
        y: b.origin.y,
        width: b.size.width,
        height: b.size.height,
    })
}
pub fn capture(_cancel: &AtomicBool) -> Result<Capture, OpError> {
    if !unsafe { CGPreflightScreenCaptureAccess() } {
        return Err(error(
            "screen_permission_required",
            "Enable Screen Recording for ReflexionOS Studio in System Settings, then restart it",
        ));
    }
    let display = CGDisplay::main();
    let image = display
        .image()
        .ok_or_else(|| error("capture_failed", "Could not capture the main display"))?;
    let (w, h) = (image.width(), image.height());
    dimensions(w as u32, h as u32)?;
    // Render into an explicit RGBA buffer rather than assuming CGImage channel order.
    let mut ctx = CGContext::create_bitmap_context(
        None,
        w,
        h,
        8,
        w * 4,
        &CGColorSpace::create_device_rgb(),
        0x4000 | 1,
    );
    ctx.draw_image(
        CGRect::new(&CGPoint::new(0., 0.), &CGSize::new(w as f64, h as f64)),
        &image,
    );
    let image = RgbaImage::from_raw(w as u32, h as u32, ctx.data().to_vec())
        .ok_or_else(|| error("capture_failed", "Invalid capture buffer"))?;
    Ok(Capture {
        image,
        geometry: geometry()?,
    })
}
fn source() -> Result<CGEventSource, OpError> {
    CGEventSource::new(CGEventSourceStateID::HIDSystemState)
        .map_err(|_| error("input_failed", "Cannot create input source"))
}
fn post(event: Result<CGEvent, ()>) -> Result<(), OpError> {
    event
        .map_err(|_| error("input_failed", "Cannot create input event"))?
        .post(CGEventTapLocation::HID);
    Ok(())
}
fn keycode(key: &str) -> u16 {
    match key {
        "Enter" => 36,
        "Tab" => 48,
        "Escape" => 53,
        "Backspace" => 51,
        "Delete" => 117,
        "Space" => 49,
        "ArrowUp" => 126,
        "ArrowDown" => 125,
        "ArrowLeft" => 123,
        "ArrowRight" => 124,
        "Home" => 115,
        "End" => 119,
        "PageUp" => 116,
        "PageDown" => 121,
        "a" => 0,
        "c" => 8,
        "v" => 9,
        "x" => 7,
        "z" => 6,
        "s" => 1,
        "f" => 3,
        "l" => 37,
        "n" => 45,
        "t" => 17,
        "w" => 13,
        _ => 0,
    }
}
pub fn execute(
    action: &Action,
    g: &Geometry,
    width: u32,
    height: u32,
    cancel: &AtomicBool,
) -> Result<(), OpError> {
    if !unsafe { CGPreflightPostEventAccess() } {
        return Err(error(
            "input_permission_required",
            "Enable Accessibility for ReflexionOS Studio in System Settings",
        ));
    }
    check_cancel(cancel)?;
    match action {
        Action::Doubleclick { x, y, button } => {
            gestures::double_click(*x, *y, button, g, width, height, cancel)?
        }
        Action::Drag { .. } => gestures::drag(action, g, width, height, cancel)?,
        Action::Click { x, y, .. } | Action::Move { x, y } => {
            let point = CGPoint::new(
                g.x + f64::from(*x) * g.width / f64::from(width),
                g.y + f64::from(*y) * g.height / f64::from(height),
            );
            post(CGEvent::new_mouse_event(
                source()?,
                CGEventType::MouseMoved,
                point,
                CGMouseButton::Left,
            ))?;
            if let Action::Click { button, .. } = action {
                check_cancel(cancel)?;
                let (down, up, button) = if button == "right" {
                    (
                        CGEventType::RightMouseDown,
                        CGEventType::RightMouseUp,
                        CGMouseButton::Right,
                    )
                } else {
                    (
                        CGEventType::LeftMouseDown,
                        CGEventType::LeftMouseUp,
                        CGMouseButton::Left,
                    )
                };
                let down = CGEvent::new_mouse_event(source()?, down, point, button)
                    .map_err(|_| error("input_failed", "Cannot create mouse event"))?;
                let up = CGEvent::new_mouse_event(source()?, up, point, button)
                    .map_err(|_| error("input_failed", "Cannot create mouse event"))?;
                down.post(CGEventTapLocation::HID);
                up.post(CGEventTapLocation::HID);
            }
        }
        Action::Scroll { delta } => post(CGEvent::new_scroll_event(
            source()?,
            ScrollEventUnit::LINE,
            1,
            -*delta,
            0,
            0,
        ))?,
        Action::Type { text } => {
            for ch in text.chars() {
                check_cancel(cancel)?;
                let event = CGEvent::new_keyboard_event(source()?, 0, true)
                    .map_err(|_| error("input_failed", "Cannot create text event"))?;
                event.set_string(&ch.to_string());
                event.post(CGEventTapLocation::HID);
                event.set_type(CGEventType::KeyUp);
                event.post(CGEventTapLocation::HID);
            }
        }
        Action::Key { key, modifiers } => {
            let mut flags = CGEventFlags::empty();
            for modifier in modifiers {
                flags |= match modifier.as_str() {
                    "Control" => CGEventFlags::CGEventFlagControl,
                    "Alt" => CGEventFlags::CGEventFlagAlternate,
                    "Shift" => CGEventFlags::CGEventFlagShift,
                    "Meta" => CGEventFlags::CGEventFlagCommand,
                    _ => CGEventFlags::empty(),
                };
            }
            let event = CGEvent::new_keyboard_event(source()?, keycode(key), true)
                .map_err(|_| error("input_failed", "Cannot create keyboard event"))?;
            event.set_flags(flags);
            event.post(CGEventTapLocation::HID);
            event.set_type(CGEventType::KeyUp);
            event.post(CGEventTapLocation::HID);
        }
    }
    Ok(())
}
pub fn release() {}
