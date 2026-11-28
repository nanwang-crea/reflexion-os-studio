use super::super::{drag_points, error, pause, validate, Action, Geometry, OpError};
use super::{
    bus::{PATH, RD},
    mapping::{character, coordinates, keysym},
    portal::Session,
};
use std::{ffi::CStr, sync::atomic::AtomicBool};
pub trait InputTarget {
    fn check(&self, cancel: &AtomicBool) -> Result<(), OpError>;
    fn notify(&self, method: &CStr, tail: &str) -> Result<(), OpError>;
}
impl InputTarget for Session {
    fn check(&self, cancel: &AtomicBool) -> Result<(), OpError> {
        Session::check(self, cancel)
    }
    fn notify(&self, method: &CStr, tail: &str) -> Result<(), OpError> {
        self.bus.call(
            RD,
            method,
            &format!("({}, @a{{sv}} {{}}, {tail})", self.path_argument()?),
            PATH,
        )?;
        Ok(())
    }
}
impl Session {
    pub fn execute(
        &mut self,
        action: &Action,
        width: u32,
        height: u32,
        cancel: &AtomicBool,
    ) -> Result<(), OpError> {
        validate(action, width, height)?;
        let expected = self.pixel_size;
        self.capture(cancel)?;
        if expected.is_none() || self.pixel_size != expected {
            return Err(error(
                "stale_observation",
                "Shared display size changed; observe again",
            ));
        }
        dispatch(
            self,
            action,
            width,
            height,
            &self.geometry,
            self.node,
            cancel,
        )
    }
}
struct Presses<'a, T: InputTarget> {
    target: &'a T,
    keys: Vec<i32>,
    buttons: Vec<i32>,
}
impl<T: InputTarget> Presses<'_, T> {
    fn key(&mut self, symbol: i32, down: bool) -> Result<(), OpError> {
        // Record before sending: a timeout may still have delivered key-down.
        if down {
            self.keys.push(symbol);
        }
        self.target.notify(
            c"NotifyKeyboardKeysym",
            &format!("int32 {symbol}, uint32 {}", u32::from(down)),
        )?;
        if !down {
            self.keys.retain(|key| *key != symbol);
        }
        Ok(())
    }
    fn release(&mut self) -> Result<(), OpError> {
        let mut failure = None;
        for key in self.keys.clone().into_iter().rev() {
            match self.key(key, false) {
                Ok(()) => (),
                Err(err) => {
                    failure = Some(err);
                }
            }
        }
        for button in self.buttons.clone() {
            match self
                .target
                .notify(c"NotifyPointerButton", &format!("int32 {button}, uint32 0"))
            {
                Ok(()) => self.buttons.retain(|held| *held != button),
                Err(err) => {
                    failure = Some(err);
                }
            }
        }
        failure.map_or(Ok(()), Err)
    }
}
impl<T: InputTarget> Drop for Presses<'_, T> {
    fn drop(&mut self) {
        // Cleanup bypasses cancellation. On failure the caller also closes the
        // Portal session; cleanup failure is never reported as successful input.
        let _ = self.release();
    }
}
pub fn dispatch<T: InputTarget>(
    target: &T,
    action: &Action,
    width: u32,
    height: u32,
    geometry: &Geometry,
    node: u32,
    cancel: &AtomicBool,
) -> Result<(), OpError> {
    validate(action, width, height)?;
    let mut presses = Presses {
        target,
        keys: vec![],
        buttons: vec![],
    };
    target.check(cancel)?;
    match action {
        Action::Click { x, y, .. } | Action::Doubleclick { x, y, .. } | Action::Move { x, y } => {
            let (x, y) = coordinates(*x, *y, width, height, geometry.width, geometry.height)?;
            target.notify(
                c"NotifyPointerMotionAbsolute",
                &format!("uint32 {node}, double {x}, double {y}"),
            )?;
            if let Action::Click { button, .. } | Action::Doubleclick { button, .. } = action {
                let count = if matches!(action, Action::Doubleclick { .. }) {
                    2
                } else {
                    1
                };
                for click in 0..count {
                    target.check(cancel)?;
                    let button = if button == "right" { 273 } else { 272 };
                    presses.buttons.push(button);
                    target.notify(c"NotifyPointerButton", &format!("int32 {button}, uint32 1"))?;
                    target.notify(c"NotifyPointerButton", &format!("int32 {button}, uint32 0"))?;
                    presses.buttons.clear();
                    if click + 1 < count {
                        pause(50, cancel)?;
                    }
                }
            }
        }
        Action::Drag {
            x,
            y,
            to_x,
            to_y,
            duration_ms,
        } => {
            let motion = |x, y| -> Result<(), OpError> {
                let (x, y) = coordinates(x, y, width, height, geometry.width, geometry.height)?;
                target.notify(
                    c"NotifyPointerMotionAbsolute",
                    &format!("uint32 {node}, double {x}, double {y}"),
                )
            };
            motion(*x, *y)?;
            target.check(cancel)?;
            presses.buttons.push(272);
            target.notify(c"NotifyPointerButton", "int32 272, uint32 1")?;
            for (x, y) in drag_points(*x, *y, *to_x, *to_y) {
                pause(duration_ms / 20, cancel)?;
                target.check(cancel)?;
                motion(x, y)?;
            }
        }
        Action::Scroll { delta } => target.notify(
            c"NotifyPointerAxisDiscrete",
            &format!("uint32 0, int32 {delta}"),
        )?,
        Action::Type { text } => {
            for ch in text.chars() {
                target.check(cancel)?;
                let symbol = character(ch);
                presses.key(symbol, true)?;
                presses.key(symbol, false)?;
            }
        }
        Action::Key { key, modifiers } => {
            for modifier in modifiers {
                target.check(cancel)?;
                presses.key(keysym(modifier)?, true)?;
            }
            target.check(cancel)?;
            let symbol = keysym(key)?;
            presses.key(symbol, true)?;
            presses.key(symbol, false)?;
        }
    }
    presses.release()
}
