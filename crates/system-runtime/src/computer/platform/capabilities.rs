use super::*;
use serde_json::{json, Value};
#[derive(Clone, Serialize)]
pub struct WindowInfo {
    pub id: String,
    pub application: String,
    pub title: String,
}
pub fn status_report(checks: Vec<Value>, window_control: bool) -> Value {
    json!({"platform":NAME,"checks":checks,"capabilities":{"windows":window_control,"focus":window_control,"focusGuard":window_control,"doubleClick":true,"drag":true}})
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
        if bounds != Some(&window_geometry(id)?) {
            return Err(error(
                "stale_observation",
                "Target window moved or resized; observe again",
            ));
        }
    }
    Ok(())
}
