use super::{
    platform,
    state::{self, Action, Snapshot},
};
use tauri::{AppHandle, Manager};

pub fn control(app: &AppHandle, action: Action) -> Result<Snapshot, String> {
    if platform::clearing()
        && !matches!(
            action,
            Action::Status | Action::Layout { .. } | Action::Close
        )
    {
        return Err("浏览数据正在清理，请稍后重试".into());
    }
    match action {
        Action::Configure { preferences } => {
            preferences.validate()?;
            if preferences.storage_mode == "persistent" && !platform::persistent_available() {
                return Err("本平台或系统版本不支持独立持久浏览配置".into());
            }
            let old = state::preferences(app);
            if old.storage_mode != preferences.storage_mode {
                #[cfg(all(
                    feature = "cef-browser",
                    any(target_os = "macos", target_os = "windows")
                ))]
                crate::browser::cef::reset_user(
                    app,
                    crate::browser::cef::CloseSource::StorageModeChange,
                );
                #[cfg(not(all(
                    feature = "cef-browser",
                    any(target_os = "macos", target_os = "windows")
                )))]
                control(app, Action::Close)?;
            }
            *app.state::<state::BrowserState>()
                .preferences
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = preferences;
        }
        Action::Newtab { url } => {
            let mut result = Ok(0);
            let mut previous = None;
            state::update(app, |state| {
                previous = state.active_tab_id;
                result = state.add_tab(url);
            });
            let id = result?;
            if let Err(error) = platform::attach(app) {
                platform::close_tab(id);
                state::update(app, |state| {
                    let _ = state.close_tab(id);
                    if let Some(previous) = previous {
                        let _ = state.select_tab(previous);
                    }
                });
                return Err(error);
            }
        }
        Action::Selecttab { tab_id } => {
            let mut result = Ok(());
            state::update(app, |state| {
                result = state.select_tab(tab_id);
            });
            result?;
            platform::attach(app)?;
        }
        Action::Closetab { tab_id } => {
            let mut result = Ok(());
            state::update(app, |state| {
                result = state.close_tab(tab_id);
            });
            result?;
            platform::close_tab(tab_id);
            if state::snapshot(app).tabs.is_empty() {
                state::update(app, |state| {
                    let _ = state.add_tab(None);
                });
            }
            platform::attach(app)?;
        }
        Action::Attach if platform::available() => {
            if state::snapshot(app).tabs.is_empty() {
                state::update(app, |state| {
                    let _ = state.add_tab(None);
                });
            }
            platform::attach(app)?;
        }
        Action::Attach | Action::Status | Action::Layout { .. } if !platform::available() => {}
        Action::Closeuser => {
            #[cfg(all(
                feature = "cef-browser",
                any(target_os = "macos", target_os = "windows")
            ))]
            crate::browser::cef::reset_user(app, crate::browser::cef::CloseSource::UserSession);
            #[cfg(not(all(
                feature = "cef-browser",
                any(target_os = "macos", target_os = "windows")
            )))]
            {
                return control(app, Action::Close);
            }
        }
        Action::Close => {
            // Invalidate tabs before native stop callbacks can report obsolete state.
            state::update(app, |state| {
                state.tabs.clear();
                state.active_tab_id = None;
                state.url = None;
                state.progress = 0.0;
                state.status = if state.available {
                    "idle"
                } else {
                    "unavailable"
                }
                .into();
                state.notice = None;
                state.can_go_back = false;
                state.can_go_forward = false;
            });
            platform::dispose();
            super::policy::audit("close", None, "disposed");
        }
        Action::Configurekeychain { mock } => {
            if mock != super::keychain::mock_enabled(app) {
                super::keychain::set_mock_enabled(app, mock)?;
            }
        }
        _ => platform::control(app, &action)?,
    }
    Ok(state::snapshot(app))
}
