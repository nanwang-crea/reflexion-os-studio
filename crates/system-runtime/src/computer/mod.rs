//! Single desktop owner, one-use observation tokens, exact approval binding.
pub mod dispatch;
mod observe;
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
    display: Option<platform::Display>,
    window_id: Option<String>,
    window_geometry: Option<Geometry>,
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
    if method == "computer.status" {
        require_empty(&input.args_json)?;
        return Ok(platform::status());
    }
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
        "computer.observe" => observe::capture(&mut state, &input, cancel),
        "computer.windows" => {
            require_empty(&input.args_json)?;
            Ok(json!({"windows":platform::windows(cancel)?}))
        }
        "computer.focus" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase", deny_unknown_fields)]
            struct Focus {
                window_id: String,
            }
            let args: Focus = serde_json::from_str(&input.args_json)
                .map_err(|_| error("invalid_request", "Invalid focus request"))?;
            if args.window_id.is_empty() || args.window_id.len() > 128 {
                return Err(error("invalid_request", "Invalid window ID"));
            }
            state.observation = None;
            state.owner = Some(input.run_id.clone());
            state.owner_expires = now() + TTL;
            platform::focus(&args.window_id, cancel)?;
            Ok(json!({"focused":true,"windowId":args.window_id,"requiresObservation":true}))
        }
        "computer.execute" => {
            let args: Execute = serde_json::from_str(&input.args_json)
                .map_err(|_| error("invalid_request", "Invalid action"))?;
            let observation = state.consume(&args.observation_id, at)?;
            // Retain the lease between observations; actions cannot be replayed.
            state.owner_expires = now() + TTL;
            platform::validate(&args.action, observation.width, observation.height)?;
            platform::verify_display(observation.display.as_ref())?;
            #[cfg(target_os = "linux")]
            if platform::geometry()? != observation.geometry {
                return Err(error(
                    "stale_observation",
                    "Display geometry changed; observe again",
                ));
            }
            platform::check_cancel(cancel)?;
            platform::verify_window(
                observation.window_id.as_deref(),
                observation.window_geometry.as_ref(),
            )?;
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

fn require_empty(args: &str) -> Result<(), OpError> {
    if serde_json::from_str::<Value>(args).ok() != Some(json!({})) {
        return Err(error(
            "invalid_request",
            "This operation accepts no parameters",
        ));
    }
    Ok(())
}
