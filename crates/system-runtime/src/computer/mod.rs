//! Single desktop owner, one-use observation tokens, exact approval binding.
pub mod dispatch;
mod platform;
#[cfg(test)]
mod tests;
use crate::{grant::require_grant, protocol::OpError};
use base64::Engine;
use image::ImageFormat;
use platform::{error, Action, Geometry};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::Cursor,
    sync::{atomic::AtomicBool, Mutex, OnceLock},
    time::{SystemTime, UNIX_EPOCH},
};

const TTL: u64 = 120_000;
#[derive(Default)]
struct DesktopState {
    owner: Option<String>,
    observation: Option<Observation>,
    used_grants: HashMap<String, u64>,
    sequence: u64,
    owner_expires: u64,
}
struct Observation {
    id: String,
    expires: u64,
    width: u32,
    height: u32,
    geometry: Geometry,
}
fn state() -> &'static Mutex<DesktopState> {
    static STATE: OnceLock<Mutex<DesktopState>> = OnceLock::new();
    STATE.get_or_init(|| Mutex::new(DesktopState::default()))
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    run_id: String,
    #[serde(default)]
    session_id: String,
    #[serde(default)]
    workspace_root: String,
    #[serde(default)]
    args_json: String,
    #[serde(default)]
    grant: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Execute {
    observation_id: String,
    action: Action,
}

impl DesktopState {
    fn release(&mut self) {
        self.owner = None;
        self.observation = None;
        self.owner_expires = 0;
        platform::release();
    }

    fn admit(&mut self, owner: &str, at: u64) -> Result<(), OpError> {
        if self.owner.is_some() && self.owner_expires <= at {
            self.release();
        }
        if self
            .owner
            .as_deref()
            .is_some_and(|current| current != owner)
        {
            return Err(error(
                "computer_busy",
                "Another Run owns the desktop; release its control first",
            ));
        }
        Ok(())
    }
    fn consume(&mut self, id: &str, at: u64) -> Result<Observation, OpError> {
        if self
            .observation
            .as_ref()
            .is_none_or(|o| o.id != id || o.expires <= at)
        {
            return Err(error(
                "stale_observation",
                "Observe the desktop again before acting",
            ));
        }
        Ok(self.observation.take().unwrap())
    }
}
pub fn handle(method: &str, params: Value, cancel: &AtomicBool) -> Result<Value, OpError> {
    let input: Request = serde_json::from_value(params)
        .map_err(|_| error("invalid_request", "Invalid desktop request"))?;
    if input.run_id.is_empty() {
        return Err(error("invalid_request", "Missing Run identity"));
    }
    let mut state = state()
        .lock()
        .map_err(|_| error("computer_unavailable", "Desktop state unavailable"))?;
    if method == "computer.release" {
        if state.owner.as_deref() == Some(&input.run_id) {
            state.release();
        }
        return Ok(json!({"released": true}));
    }
    platform::check_cancel(cancel)?;
    let at = now();
    let grant = require_grant(
        &input.grant,
        &input.workspace_root,
        method,
        &[input.args_json.clone()],
    )?;
    let grant_json: Value =
        serde_json::from_str(&input.grant).map_err(|_| error("invalid_grant", "Invalid grant"))?;
    if grant.source != "once" || grant_json["sessionId"].as_str() != Some(input.session_id.as_str())
    {
        return Err(error(
            "invalid_grant",
            "Desktop access requires matching one-time approval",
        ));
    }
    state.used_grants.retain(|_, expires| *expires > at);
    if state.used_grants.contains_key(&grant.grant_id) {
        return Err(error("grant_replayed", "Desktop approval already consumed"));
    }
    if state.used_grants.len() >= 4096 {
        return Err(error("computer_busy", "Desktop approval budget exceeded"));
    }
    state.used_grants.insert(grant.grant_id, grant.expires_at);
    state.admit(&input.run_id, at)?;
    let result = (|| match method {
        "computer.observe" => {
            let args: Value = serde_json::from_str(&input.args_json)
                .map_err(|_| error("invalid_request", "Invalid observation"))?;
            if args != json!({}) {
                return Err(error("invalid_request", "Observe accepts no parameters"));
            }
            // Reserve before capture: cancellation/encoding failure must still
            // own and close the newly-created native authorization session.
            state.owner = Some(input.run_id.clone());
            state.owner_expires = now() + TTL;
            let mut capture = platform::capture(cancel)?;
            platform::check_cancel(cancel)?;
            platform::dimensions(capture.image.width(), capture.image.height())?;
            capture.image = image::imageops::thumbnail(&capture.image, 1600, 1600);
            let mut bytes;
            loop {
                platform::check_cancel(cancel)?;
                bytes = Cursor::new(Vec::new());
                capture
                    .image
                    .write_to(&mut bytes, ImageFormat::Png)
                    .map_err(|_| error("capture_failed", "Could not encode screenshot"))?;
                if bytes.get_ref().len() <= 4 * 1024 * 1024 {
                    break;
                }
                let w = capture.image.width() / 2;
                let h = capture.image.height() / 2;
                if w == 0 || h == 0 {
                    return Err(error(
                        "capture_too_large",
                        "Screenshot exceeds asset budget",
                    ));
                }
                capture.image = image::imageops::thumbnail(&capture.image, w, h);
            }
            let (width, height) = capture.image.dimensions();
            state.sequence += 1;
            let id = format!("{}-{}-{}", std::process::id(), now(), state.sequence);
            let expires = now() + TTL;
            state.observation = Some(Observation {
                id: id.clone(),
                expires,
                width,
                height,
                geometry: capture.geometry,
            });
            state.owner = Some(input.run_id.clone());
            state.owner_expires = expires;
            Ok(
                json!({"observationId": id, "expiresAt": expires, "width": width, "height": height, "platform": platform::NAME, "image": {"mimeType": "image/png", "base64": base64::engine::general_purpose::STANDARD.encode(bytes.into_inner())}}),
            )
        }
        "computer.execute" => {
            let args: Execute = serde_json::from_str(&input.args_json)
                .map_err(|_| error("invalid_request", "Invalid action"))?;
            let observation = state.consume(&args.observation_id, at)?;
            // Retain the lease between observations; actions cannot be replayed.
            state.owner_expires = now() + TTL;
            platform::validate(&args.action, observation.width, observation.height)?;
            if platform::geometry()? != observation.geometry {
                return Err(error(
                    "stale_observation",
                    "Display geometry changed; observe again",
                ));
            }
            platform::check_cancel(cancel)?;
            platform::execute(
                &args.action,
                &observation.geometry,
                observation.width,
                observation.height,
                cancel,
            )?;
            Ok(json!({"submitted": true, "requiresObservation": true}))
        }
        _ => Err(error("method_not_found", "Unknown desktop operation")),
    })();
    if result.is_err() && state.owner.as_deref() == Some(input.run_id.as_str()) {
        state.release();
    }
    result
}
