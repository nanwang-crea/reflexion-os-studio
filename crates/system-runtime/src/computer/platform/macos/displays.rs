use super::*;
pub fn displays() -> Result<Vec<Display>, OpError> {
    CGDisplay::active_displays()
        .map_err(|_| error("display_unavailable", "Cannot enumerate displays"))?
        .into_iter()
        .map(|id| {
            let d = CGDisplay::new(id);
            let b = d.bounds();
            Ok(Display {
                id: format!("mac-{id}"),
                primary: d.is_main(),
                geometry: Geometry {
                    x: b.origin.x,
                    y: b.origin.y,
                    width: b.size.width,
                    height: b.size.height,
                },
                pixel_width: d.pixels_wide() as u32,
                pixel_height: d.pixels_high() as u32,
            })
        })
        .collect()
}
pub(super) fn native_display(display: &Display) -> Result<CGDisplay, OpError> {
    let id = display
        .id
        .strip_prefix("mac-")
        .and_then(|s| s.parse().ok())
        .ok_or_else(|| error("display_unavailable", "Invalid display ID"))?;
    Ok(CGDisplay::new(id))
}
