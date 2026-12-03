//! Browser creation must never nest inside CEF callbacks.
use crate::browser::{state::Action, window};
use cef::{ImplRequestContext, RequestContext};

pub fn open(app: tauri::AppHandle, origin_context: RequestContext, url: String) {
    super::pump::defer(move || {
        // The opener may already have closed. Only a live, unchanged browser
        // profile can receive the queued destination.
        if super::accepting()
            && super::registry::user_context()
                .is_some_and(|mut current| origin_context.is_same(Some(&mut current)) != 0)
        {
            if window::control(&app, Action::Newtab { url: Some(url) }).is_err() {
                crate::logging::write("[cef-tab] event=popup-open-failed");
            }
        }
    });
}
