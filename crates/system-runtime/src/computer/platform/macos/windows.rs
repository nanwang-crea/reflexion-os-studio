use super::accessibility as ax;
use super::*;
use core_foundation::{
    array::CFArray,
    base::{CFType, TCFType},
    boolean::CFBoolean,
    dictionary::CFDictionary,
    number::CFNumber,
    string::CFString,
};
use core_graphics::window::{
    copy_window_info, kCGWindowListExcludeDesktopElements, kCGWindowListOptionOnScreenOnly,
};
use std::{cell::RefCell, collections::HashSet};
struct Entry {
    info: WindowInfo,
    element: CFType,
    pid: i32,
}
#[derive(Default)]
struct Catalog {
    entries: Vec<Entry>,
    sequence: u64,
}
// Computer jobs run on one dedicated worker. Never move AX references across
// threads, and replace the bounded catalog on each explicitly approved listing.
thread_local! {static CATALOG:RefCell<Catalog>=RefCell::new(Catalog::default());}
fn value(dict: &CFDictionary, key: &str) -> Option<CFType> {
    let key = CFString::new(key);
    let raw = dict.find(key.as_CFTypeRef())?;
    Some(unsafe { CFType::wrap_under_get_rule(*raw) })
}
pub fn windows(cancel: &AtomicBool) -> Result<Vec<WindowInfo>, OpError> {
    ax::trusted()?;
    let list = copy_window_info(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
        0,
    )
    .ok_or_else(|| error("window_unavailable", "Unable to list desktop windows"))?;
    let mut seen = HashSet::new();
    let mut entries = Vec::new();
    for item in list.iter() {
        check_cancel(cancel)?;
        let obj = unsafe { CFType::wrap_under_get_rule(*item) };
        let Some(dict) = obj.downcast::<CFDictionary>() else {
            continue;
        };
        let Some(pid) = value(&dict, "kCGWindowOwnerPID")
            .and_then(|v| v.downcast::<CFNumber>())
            .and_then(|v| v.to_i32())
        else {
            continue;
        };
        if pid <= 0 || !seen.insert(pid) {
            continue;
        }
        let application = value(&dict, "kCGWindowOwnerName")
            .and_then(|v| v.downcast::<CFString>())
            .map(|v| v.to_string())
            .unwrap_or_default();
        let Ok(raw) = ax::attribute(&ax::app(pid), "AXWindows") else {
            continue;
        };
        let Some(array) = raw.downcast::<CFArray>() else {
            continue;
        };
        for item in array.iter() {
            check_cancel(cancel)?;
            if entries.len() >= 256 {
                break;
            }
            let element = unsafe { CFType::wrap_under_get_rule(*item) };
            let title = ax::attribute(&element, "AXTitle")
                .ok()
                .and_then(|v| v.downcast::<CFString>())
                .map(|v| v.to_string())
                .unwrap_or_default();
            let id = CATALOG.with(|catalog| {
                let mut catalog = catalog.borrow_mut();
                catalog.sequence += 1;
                format!("mac-{}-{}", pid, catalog.sequence)
            });
            entries.push(Entry {
                info: WindowInfo {
                    id,
                    application: application.chars().take(256).collect(),
                    title: title.chars().take(512).collect(),
                },
                element,
                pid,
            });
        }
        if entries.len() >= 256 {
            break;
        }
    }
    let result = entries.iter().map(|entry| entry.info.clone()).collect();
    CATALOG.with(|catalog| catalog.borrow_mut().entries = entries);
    Ok(result)
}
pub fn active_window() -> Result<Option<String>, OpError> {
    ax::trusted()?;
    let app = ax::attribute(&ax::system(), "AXFocusedApplication")?;
    let window = ax::attribute(&app, "AXFocusedWindow")?;
    Ok(CATALOG.with(|catalog| {
        catalog
            .borrow()
            .entries
            .iter()
            .find(|entry| entry.element == window)
            .map(|entry| entry.info.id.clone())
    }))
}
pub fn focus(id: &str, cancel: &AtomicBool) -> Result<(), OpError> {
    ax::trusted()?;
    check_cancel(cancel)?;
    let (element, pid) = CATALOG
        .with(|catalog| {
            catalog
                .borrow()
                .entries
                .iter()
                .find(|entry| entry.info.id == id)
                .map(|entry| (entry.element.clone(), entry.pid))
        })
        .ok_or_else(|| {
            error(
                "window_unavailable",
                "Window ID expired; list windows again",
            )
        })?;
    ax::attribute(&element, "AXTitle")?; // Verify the retained window still exists.
    ax::set(
        &ax::app(pid),
        "AXFrontmost",
        &CFBoolean::true_value().as_CFType(),
    )?;
    ax::raise(&element)?;
    for _ in 0..20 {
        check_cancel(cancel)?;
        if active_window()?.as_deref() == Some(id) {
            return Ok(());
        }
        pause(25, cancel)?;
    }
    Err(error(
        "window_focus_denied",
        "Target did not become foreground; switch manually and observe",
    ))
}
pub fn status() -> serde_json::Value {
    let screen = unsafe { super::CGPreflightScreenCaptureAccess() };
    let input = unsafe { ax::AXIsProcessTrusted() };
    status_report(vec![check("screen-recording",if screen{"available"}else{"permission-required"},"Enable Screen Recording in System Settings"),check("accessibility",if input{"available"}else{"permission-required"},"Enable Accessibility in System Settings; no permission prompt is opened by this diagnostic")],true)
}

pub fn window_geometry(id: &str) -> Result<Geometry, OpError> {
    let element = CATALOG
        .with(|catalog| {
            catalog
                .borrow()
                .entries
                .iter()
                .find(|entry| entry.info.id == id)
                .map(|entry| entry.element.clone())
        })
        .ok_or_else(|| {
            error(
                "window_unavailable",
                "Window ID expired; list windows again",
            )
        })?;
    ax::frame(&element)
}
