use super::*;
use serde_json::{json, Value};
#[derive(Clone, Serialize)]
pub struct WindowInfo {
    pub id: String,
    pub application: String,
    pub title: String,
}
pub fn status_report(checks: Vec<Value>, window_control: bool) -> Value {
    let result = json!({"platform":NAME,"checks":checks,"capabilities":{"windows":window_control,"focus":window_control,"focusGuard":window_control,"doubleClick":true,"drag":true}});
    #[cfg(not(target_os = "linux"))]
    let mut result = result;
    #[cfg(not(target_os = "linux"))]
    match displays() {
        Ok(displays) => {
            result["displays"] = json!(displays);
        }
        Err(_) => {
            result["checks"].as_array_mut().unwrap().push(check(
                "displays",
                "unknown",
                "Could not enumerate active displays",
            ));
        }
    }
    result
}
pub fn check(name: &str, status: &str, message: &str) -> Value {
    json!({"name":name,"status":status,"message":message})
}
pub fn verify_focus(expected: Option<&str>) -> Result<(), OpError> {
    if expected.is_none() {
        return Ok(());
    }
    ensure_focus(expected, active_window()?.as_deref())
}
fn ensure_focus(expected: Option<&str>, actual: Option<&str>) -> Result<(), OpError> {
    if expected.is_some() && expected != actual {
        return Err(error(
            "window_focus_changed",
            "Target window is not foreground; focus it and observe again",
        ));
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn focus_mismatch_and_missing_target_are_rejected() {
        assert!(ensure_focus(Some("a"), Some("a")).is_ok());
        assert!(ensure_focus(Some("a"), Some("b")).is_err());
        assert!(ensure_focus(Some("a"), None).is_err());
        assert!(ensure_focus(None, None).is_ok());
    }
}

pub fn verify_window(expected: Option<&str>, bounds: Option<&Geometry>) -> Result<(), OpError> {
    verify_focus(expected)?;
    if let Some(id) = expected {
        let expected = bounds.ok_or_else(|| {
            error(
                "stale_observation",
                "Missing target window bounds; observe again",
            )
        })?;
        ensure_bounds(expected, &window_geometry(id)?)?;
    }
    Ok(())
}

pub fn verify_target_on_display(
    target: Option<&Geometry>,
    display: &Geometry,
) -> Result<(), OpError> {
    if let Some(target) = target {
        if ![target.x, target.y, target.width, target.height]
            .iter()
            .all(|value| value.is_finite())
            || target.width <= 0.
            || target.height <= 0.
            || target.x >= display.x + display.width
            || target.x + target.width <= display.x
            || target.y >= display.y + display.height
            || target.y + target.height <= display.y
        {
            return Err(error("window_outside_capture","Target window is outside the selected display; omit displayId to select its display automatically"));
        }
    }
    Ok(())
}
fn ensure_bounds(expected: &Geometry, actual: &Geometry) -> Result<(), OpError> {
    if expected != actual {
        return Err(error(
            "stale_observation",
            "Target window moved or resized; observe again",
        ));
    }
    Ok(())
}
#[cfg(test)]
mod geometry_tests {
    use super::*;
    fn frame(x: f64, y: f64, width: f64, height: f64) -> Geometry {
        Geometry {
            x,
            y,
            width,
            height,
        }
    }
    #[test]
    fn moved_or_resized_window_invalidates_observation() {
        let observed = frame(0., 0., 400., 300.);
        assert!(ensure_bounds(&observed, &observed).is_ok());
        assert!(ensure_bounds(&observed, &frame(10., 0., 400., 300.)).is_err());
        assert!(ensure_bounds(&observed, &frame(0., 0., 500., 300.)).is_err());
    }
    #[test]
    fn invisible_target_is_rejected_but_primary_screen_mode_is_preserved() {
        let display = frame(0., 0., 1920., 1080.);
        assert!(verify_target_on_display(None, &display).is_ok());
        assert!(verify_target_on_display(Some(&frame(10., 20., 400., 300.)), &display).is_ok());
        assert!(verify_target_on_display(Some(&frame(1920., 0., 400., 300.)), &display).is_err());
        assert!(verify_target_on_display(Some(&frame(-400., 0., 400., 300.)), &display).is_err());
        assert!(
            verify_target_on_display(Some(&frame(f64::NAN, 0., 400., 300.)), &display).is_err()
        );
    }
}
