//! Context initialization must finish before changing Chromium preferences.
use crate::browser::state;
use cef::*;
pub fn user(app: &tauri::AppHandle) -> Result<RequestContext, String> {
    if let Some(context) = super::registry::user_context() {
        return Ok(context);
    }
    let settings = RequestContextSettings {
        cache_path: if state::preferences(app).storage_mode == "persistent" {
            CefString::from(
                super::storage::user(app)?
                    .to_str()
                    .ok_or("invalid CEF profile path")?,
            )
        } else {
            CefString::default()
        },
        ..Default::default()
    };
    let context =
        request_context_create_context(Some(&settings), None).ok_or("CEF context unavailable")?;
    super::registry::set_user_context(context.clone());
    Ok(context)
}
