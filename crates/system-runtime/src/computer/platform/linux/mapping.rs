use super::super::{error, OpError};
pub fn coordinates(
    x: u32,
    y: u32,
    width: u32,
    height: u32,
    logical_width: f64,
    logical_height: f64,
) -> Result<(f64, f64), OpError> {
    if x >= width
        || y >= height
        || !logical_width.is_finite()
        || !logical_height.is_finite()
        || logical_width <= 0.
        || logical_height <= 0.
    {
        return Err(error(
            "invalid_request",
            "Invalid shared stream coordinates",
        ));
    }
    Ok((
        x as f64 * logical_width / width as f64,
        y as f64 * logical_height / height as f64,
    ))
}
pub fn character(ch: char) -> i32 {
    match ch {
        '\n' => 0xff0d,
        '\t' => 0xff09,
        ch if (ch as u32) <= 255 => ch as i32,
        ch => 0x01000000 | ch as i32,
    }
}
pub fn keysym(key: &str) -> Result<i32, OpError> {
    Ok(match key {
        "Enter" => 0xff0d,
        "Tab" => 0xff09,
        "Escape" => 0xff1b,
        "Backspace" => 0xff08,
        "Delete" => 0xffff,
        "Space" => 32,
        "ArrowUp" => 0xff52,
        "ArrowDown" => 0xff54,
        "ArrowLeft" => 0xff51,
        "ArrowRight" => 0xff53,
        "Home" => 0xff50,
        "End" => 0xff57,
        "PageUp" => 0xff55,
        "PageDown" => 0xff56,
        "Control" => 0xffe3,
        "Shift" => 0xffe1,
        "Alt" => 0xffe9,
        "Meta" => 0xffeb,
        key if key.len() == 1 && key.is_ascii() => key.as_bytes()[0] as i32,
        _ => return Err(error("invalid_request", "Unsupported desktop key")),
    })
}
