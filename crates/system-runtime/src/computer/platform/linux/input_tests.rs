use super::super::{check_cancel, error, Action, Geometry, OpError};
use super::input::{dispatch, InputTarget};
use std::{
    cell::RefCell,
    ffi::CStr,
    sync::atomic::{AtomicBool, Ordering},
};
struct Fake<'a> {
    events: RefCell<Vec<String>>,
    fail: Option<usize>,
    cancel_after: Option<usize>,
    cancelled: &'a AtomicBool,
}
impl InputTarget for Fake<'_> {
    fn check(&self, cancel: &AtomicBool) -> Result<(), OpError> {
        check_cancel(cancel)
    }
    fn notify(&self, method: &CStr, tail: &str) -> Result<(), OpError> {
        let mut events = self.events.borrow_mut();
        events.push(format!("{} {tail}", method.to_string_lossy()));
        if self.cancel_after == Some(events.len()) {
            self.cancelled.store(true, Ordering::Release);
        }
        if self.fail == Some(events.len()) {
            Err(error("portal_timeout", "Simulated uncertain delivery"))
        } else {
            Ok(())
        }
    }
}
fn run(fake: &Fake, action: Action) -> Result<(), OpError> {
    dispatch(
        fake,
        &action,
        1600,
        900,
        &Geometry {
            x: 0.,
            y: 0.,
            width: 1920.,
            height: 1080.,
        },
        42,
        fake.cancelled,
    )
}
#[test]
fn failed_mouse_press_still_releases_button_on_same_stream() {
    let cancelled = AtomicBool::new(false);
    let fake = Fake {
        events: RefCell::new(vec![]),
        fail: Some(2),
        cancel_after: None,
        cancelled: &cancelled,
    };
    assert!(run(
        &fake,
        Action::Click {
            x: 400,
            y: 225,
            button: "left".into()
        }
    )
    .is_err());
    assert_eq!(
        *fake.events.borrow(),
        vec![
            "NotifyPointerMotionAbsolute uint32 42, double 480, double 270",
            "NotifyPointerButton int32 272, uint32 1",
            "NotifyPointerButton int32 272, uint32 0",
        ]
    );
}
#[test]
fn cancellation_after_modifier_press_releases_modifier() {
    let cancelled = AtomicBool::new(false);
    let fake = Fake {
        events: RefCell::new(vec![]),
        fail: None,
        cancel_after: Some(1),
        cancelled: &cancelled,
    };
    assert!(run(
        &fake,
        Action::Key {
            key: "a".into(),
            modifiers: vec!["Control".into()]
        }
    )
    .is_err());
    assert_eq!(
        *fake.events.borrow(),
        vec![
            "NotifyKeyboardKeysym int32 65507, uint32 1",
            "NotifyKeyboardKeysym int32 65507, uint32 0"
        ]
    );
}
#[test]
fn uncertain_key_delivery_releases_key_then_modifier() {
    let cancelled = AtomicBool::new(false);
    let fake = Fake {
        events: RefCell::new(vec![]),
        fail: Some(2),
        cancel_after: None,
        cancelled: &cancelled,
    };
    assert!(run(
        &fake,
        Action::Key {
            key: "a".into(),
            modifiers: vec!["Control".into()]
        }
    )
    .is_err());
    let events = fake.events.borrow();
    assert_eq!(
        &events[2..],
        [
            "NotifyKeyboardKeysym int32 97, uint32 0",
            "NotifyKeyboardKeysym int32 65507, uint32 0"
        ]
    );
}
#[test]
fn failed_modifier_release_reports_error_and_retries_cleanup() {
    let cancelled = AtomicBool::new(false);
    let fake = Fake {
        events: RefCell::new(vec![]),
        fail: Some(4),
        cancel_after: None,
        cancelled: &cancelled,
    };
    assert!(run(
        &fake,
        Action::Key {
            key: "a".into(),
            modifiers: vec!["Control".into()]
        }
    )
    .is_err());
    let events = fake.events.borrow();
    assert_eq!(events.len(), 5);
    assert_eq!(events[3], events[4]);
}
#[test]
fn cancelled_input_sends_no_events() {
    let cancelled = AtomicBool::new(true);
    let fake = Fake {
        events: RefCell::new(vec![]),
        fail: None,
        cancel_after: None,
        cancelled: &cancelled,
    };
    assert!(run(&fake, Action::Type { text: "中".into() }).is_err());
    assert!(fake.events.borrow().is_empty());
}
