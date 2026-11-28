//! A dedicated bounded worker keeps stdin/cancel responsive during capture/input.
use crate::protocol::{emit, error_response, ok_response};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, SyncSender},
        Arc, Mutex, OnceLock,
    },
};
struct Job {
    request: Value,
    cancelled: Arc<AtomicBool>,
}
fn active() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static ACTIVE: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    ACTIVE.get_or_init(|| Mutex::new(HashMap::new()))
}
pub fn cancel(id: &Value) {
    if let Ok(active) = active().lock() {
        if let Some(flag) = active.get(&id.to_string()) {
            flag.store(true, Ordering::Release);
        }
    }
}
fn sender() -> &'static SyncSender<Job> {
    static SENDER: OnceLock<SyncSender<Job>> = OnceLock::new();
    SENDER.get_or_init(|| {
        let (tx, rx) = mpsc::sync_channel::<Job>(8);
        std::thread::spawn(move || {
            for job in rx {
                let id = job.request["id"].clone();
                let result = super::handle(
                    job.request["method"].as_str().unwrap_or(""),
                    job.request["params"].clone(),
                    &job.cancelled,
                );
                let reply = match result {
                    Ok(result) => ok_response(id.clone(), result),
                    Err(e) => error_response(
                        id.clone(),
                        -32000,
                        &e.message,
                        Some(json!({"code": e.code})),
                    ),
                };
                emit(reply);
                if let Ok(mut active) = active().lock() {
                    active.remove(&id.to_string());
                }
            }
        });
        tx
    })
}
pub fn submit(request: Value) {
    let id = request["id"].clone();
    let flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut active) = active().lock() {
        active.insert(id.to_string(), flag.clone());
    }
    if sender()
        .try_send(Job {
            request,
            cancelled: flag,
        })
        .is_err()
    {
        if let Ok(mut active) = active().lock() {
            active.remove(&id.to_string());
        }
        emit(error_response(
            id,
            -32000,
            "Desktop worker busy",
            Some(json!({"code":"computer_busy"})),
        ));
    }
}

pub fn shutdown() {
    if let Ok(active) = active().lock() {
        for flag in active.values() {
            flag.store(true, Ordering::Release);
        }
    }
    super::platform::release();
}
