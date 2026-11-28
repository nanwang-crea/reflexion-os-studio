use super::super::input_cleanup::paired;
use super::*;
#[repr(C)]
#[derive(Clone, Copy)]
struct Mouse {
    dx: i32,
    dy: i32,
    data: u32,
    flags: u32,
    time: u32,
    extra: usize,
}
#[repr(C)]
#[derive(Clone, Copy)]
struct Keyboard {
    vk: u16,
    scan: u16,
    flags: u32,
    time: u32,
    extra: usize,
}
#[repr(C)]
union Event {
    mouse: Mouse,
    keyboard: Keyboard,
}
#[repr(C)]
struct Input {
    kind: u32,
    event: Event,
}
#[link(name = "user32")]
extern "system" {
    fn SendInput(count: u32, inputs: *const Input, size: i32) -> u32;
    fn GetDoubleClickTime() -> u32;
    fn SetCursorPos(x: i32, y: i32) -> i32;
}
fn send(input: Input) -> Result<(), OpError> {
    if unsafe { SendInput(1, &input, std::mem::size_of::<Input>() as i32) } != 1 {
        Err(error(
            "input_failed",
            "Input not accepted; check desktop focus and target integrity level (UIPI)",
        ))
    } else {
        Ok(())
    }
}
fn mouse(flags: u32, data: u32) -> Result<(), OpError> {
    send(Input {
        kind: 0,
        event: Event {
            mouse: Mouse {
                dx: 0,
                dy: 0,
                data,
                flags,
                time: 0,
                extra: 0,
            },
        },
    })
}
fn key(vk: u16, scan: u16, flags: u32) -> Result<(), OpError> {
    send(Input {
        kind: 1,
        event: Event {
            keyboard: Keyboard {
                vk,
                scan,
                flags,
                time: 0,
                extra: 0,
            },
        },
    })
}
fn code(name: &str) -> u16 {
    match name {
        "Control" => 0x11,
        "Alt" => 0x12,
        "Shift" => 0x10,
        "Meta" => 0x5B,
        "Enter" => 13,
        "Tab" => 9,
        "Escape" => 27,
        "Backspace" => 8,
        "Delete" => 46,
        "Space" => 32,
        "ArrowUp" => 38,
        "ArrowDown" => 40,
        "ArrowLeft" => 37,
        "ArrowRight" => 39,
        "Home" => 36,
        "End" => 35,
        "PageUp" => 33,
        "PageDown" => 34,
        _ => name.as_bytes()[0].to_ascii_uppercase() as u16,
    }
}
pub fn execute(
    action: &Action,
    g: &Geometry,
    width: u32,
    height: u32,
    cancel: &AtomicBool,
) -> Result<(), OpError> {
    check_cancel(cancel)?;
    match action {
        Action::Doubleclick { x, y, button } => {
            for click in 0..2 {
                execute(
                    &Action::Click {
                        x: *x,
                        y: *y,
                        button: button.clone(),
                    },
                    g,
                    width,
                    height,
                    cancel,
                )?;
                if click == 0 {
                    pause(
                        (unsafe { GetDoubleClickTime() } as u64 / 4).clamp(1, 50),
                        cancel,
                    )?;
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
            execute(&Action::Move { x: *x, y: *y }, g, width, height, cancel)?;
            paired(
                || {
                    check_cancel(cancel)?;
                    mouse(2, 0)?;
                    for (x, y) in drag_points(*x, *y, *to_x, *to_y) {
                        pause(duration_ms / 20, cancel)?;
                        execute(&Action::Move { x, y }, g, width, height, cancel)?;
                    }
                    Ok(())
                },
                || mouse(4, 0),
            )?;
        }
        Action::Move { x, y } | Action::Click { x, y, .. } => {
            let x = (g.x + f64::from(*x) * g.width / f64::from(width)) as i32;
            let y = (g.y + f64::from(*y) * g.height / f64::from(height)) as i32;
            if unsafe { SetCursorPos(x, y) } == 0 {
                return Err(error("input_failed", "Cannot move pointer"));
            }
            if let Action::Click { button, .. } = action {
                check_cancel(cancel)?;
                let (down, up) = if button == "right" { (8, 16) } else { (2, 4) };
                paired(|| mouse(down, 0), || mouse(up, 0))?;
            }
        }
        Action::Scroll { delta } => mouse(0x0800, (-delta * 120) as u32)?,
        Action::Type { text } => {
            for unit in text.encode_utf16() {
                check_cancel(cancel)?;
                paired(|| key(0, unit, 4), || key(0, unit, 4 | 2))?;
            }
        }
        Action::Key {
            key: name,
            modifiers,
        } => {
            let mut held = Vec::new();
            let result = (|| {
                for modifier in modifiers {
                    check_cancel(cancel)?;
                    let vk = code(modifier);
                    let flags = extended(vk);
                    held.push((vk, flags));
                    key(vk, 0, flags)?;
                }
                check_cancel(cancel)?;
                let vk = code(name);
                let flags = extended(vk);
                held.push((vk, flags));
                key(vk, 0, flags)
            })();
            let mut cleanup = Ok(());
            for (vk, flags) in held.into_iter().rev() {
                let released = paired(|| Ok(()), || key(vk, 0, flags | 2));
                if released.is_err() {
                    cleanup = released;
                }
            }
            result?;
            cleanup?;
        }
    }
    Ok(())
}

fn extended(vk: u16) -> u32 {
    u32::from([33, 34, 35, 36, 37, 38, 39, 40, 46, 0x5B].contains(&vk))
}
