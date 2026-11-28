use super::*;
use core_graphics::event::EventField;
fn point(x: u32, y: u32, g: &Geometry, w: u32, h: u32) -> CGPoint {
    CGPoint::new(
        g.x + x as f64 * g.width / w as f64,
        g.y + y as f64 * g.height / h as f64,
    )
}
pub fn double_click(
    x: u32,
    y: u32,
    button: &str,
    g: &Geometry,
    w: u32,
    h: u32,
    cancel: &AtomicBool,
) -> Result<(), OpError> {
    let point = point(x, y, g, w, h);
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
    for count in 1..=2 {
        check_cancel(cancel)?;
        let down = CGEvent::new_mouse_event(source()?, down, point, button)
            .map_err(|_| error("input_failed", "Cannot create double click"))?;
        let up = CGEvent::new_mouse_event(source()?, up, point, button)
            .map_err(|_| error("input_failed", "Cannot create mouse release"))?;
        down.set_integer_value_field(EventField::MOUSE_EVENT_CLICK_STATE, count);
        up.set_integer_value_field(EventField::MOUSE_EVENT_CLICK_STATE, count);
        down.post(CGEventTapLocation::HID);
        up.post(CGEventTapLocation::HID);
        if count == 1 {
            pause(50, cancel)?;
        }
    }
    Ok(())
}
struct Release(CGEvent);
impl Drop for Release {
    fn drop(&mut self) {
        self.0.post(CGEventTapLocation::HID);
    }
}
pub fn drag(
    action: &Action,
    g: &Geometry,
    w: u32,
    h: u32,
    cancel: &AtomicBool,
) -> Result<(), OpError> {
    let Action::Drag {
        x,
        y,
        to_x,
        to_y,
        duration_ms,
    } = action
    else {
        return Err(error("invalid_request", "Expected drag"));
    };
    let start = point(*x, *y, g, w, h);
    let down = CGEvent::new_mouse_event(
        source()?,
        CGEventType::LeftMouseDown,
        start,
        CGMouseButton::Left,
    )
    .map_err(|_| error("input_failed", "Cannot create drag"))?;
    let up = CGEvent::new_mouse_event(
        source()?,
        CGEventType::LeftMouseUp,
        start,
        CGMouseButton::Left,
    )
    .map_err(|_| error("input_failed", "Cannot create release"))?;
    let motion = CGEvent::new_mouse_event(
        source()?,
        CGEventType::LeftMouseDragged,
        start,
        CGMouseButton::Left,
    )
    .map_err(|_| error("input_failed", "Cannot create drag motion"))?;
    check_cancel(cancel)?;
    let release = Release(up);
    down.post(CGEventTapLocation::HID);
    for (x, y) in drag_points(*x, *y, *to_x, *to_y) {
        pause(duration_ms / 20, cancel)?;
        let point = point(x, y, g, w, h);
        release.0.set_location(point);
        motion.set_location(point);
        motion.post(CGEventTapLocation::HID);
    }
    Ok(())
}
