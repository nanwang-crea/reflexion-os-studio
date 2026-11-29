use super::*;

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Display {
    pub id: String,
    pub primary: bool,
    pub geometry: Geometry,
    pub pixel_width: u32,
    pub pixel_height: u32,
}

#[cfg(any(not(target_os = "linux"), test))]
pub fn select_display(
    displays: &[Display],
    id: Option<&str>,
    window: Option<&Geometry>,
) -> Result<Display, OpError> {
    if let Some(id) = id {
        return displays
            .iter()
            .find(|d| d.id == id)
            .cloned()
            .ok_or_else(|| {
                error(
                    "display_unavailable",
                    "Display disconnected or ID expired; refresh computer.status",
                )
            });
    }
    if let Some(window) = window {
        return displays
            .iter()
            .filter_map(|d| {
                let g = &d.geometry;
                let width = (g.x + g.width).min(window.x + window.width) - g.x.max(window.x);
                let height = (g.y + g.height).min(window.y + window.height) - g.y.max(window.y);
                (width > 0. && height > 0.).then_some((width * height, d))
            })
            .max_by(|a, b| a.0.total_cmp(&b.0))
            .map(|(_, d)| d.clone())
            .ok_or_else(|| {
                error(
                    "window_outside_capture",
                    "Target window does not intersect an active display",
                )
            });
    }
    displays
        .iter()
        .find(|d| d.primary)
        .cloned()
        .ok_or_else(|| error("display_unavailable", "No active primary display"))
}

pub fn observation_display(
    id: Option<&str>,
    window: Option<&Geometry>,
) -> Result<Option<Display>, OpError> {
    #[cfg(not(target_os = "linux"))]
    {
        select_display(&displays()?, id, window).map(Some)
    }
    #[cfg(target_os = "linux")]
    {
        let _ = window;
        if id.is_some() {
            return Err(error(
                "display_selection_unsupported",
                "Select the shared display in the Portal dialog",
            ));
        }
        Ok(None)
    }
}
pub fn verify_display(expected: Option<&Display>) -> Result<(), OpError> {
    if let Some(expected) = expected {
        let current = observation_display(Some(&expected.id), None)?;
        ensure_display(expected, current.as_ref())?;
    }
    Ok(())
}
fn ensure_display(expected: &Display, current: Option<&Display>) -> Result<(), OpError> {
    if current != Some(expected) {
        return Err(error(
            "stale_observation",
            "Display layout or resolution changed; observe again",
        ));
    }
    Ok(())
}
pub fn capture_display(display: Option<&Display>, cancel: &AtomicBool) -> Result<Capture, OpError> {
    #[cfg(not(target_os = "linux"))]
    {
        capture_on_display(
            display.ok_or_else(|| error("display_unavailable", "Missing display"))?,
            cancel,
        )
    }
    #[cfg(target_os = "linux")]
    {
        let _ = display;
        capture(cancel)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn display(id: &str, x: f64, y: f64, primary: bool) -> Display {
        Display {
            id: id.into(),
            primary,
            geometry: Geometry {
                x,
                y,
                width: 1920.,
                height: 1080.,
            },
            pixel_width: 3840,
            pixel_height: 2160,
        }
    }
    #[test]
    fn selects_primary_explicit_and_largest_window_intersection() {
        let screens = vec![
            display("left", -1920., 0., false),
            display("main", 0., 0., true),
            display("top", 0., -1080., false),
        ];
        assert_eq!(select_display(&screens, None, None).unwrap().id, "main");
        assert_eq!(
            select_display(&screens, Some("top"), None).unwrap().id,
            "top"
        );
        let window = Geometry {
            x: -600.,
            y: 100.,
            width: 800.,
            height: 600.,
        };
        assert_eq!(
            select_display(&screens, None, Some(&window)).unwrap().id,
            "left"
        );
        assert!(select_display(&screens, Some("unplugged"), None).is_err());
        assert!(select_display(&[], None, None).is_err());
        assert!(select_display(
            &screens,
            None,
            Some(&Geometry {
                x: 10000.,
                ..window
            })
        )
        .is_err());
    }
    #[test]
    fn layout_resolution_identity_and_disconnect_invalidate_observation() {
        let expected = display("left", -1920., 0., false);
        assert!(ensure_display(&expected, Some(&expected)).is_ok());
        assert!(ensure_display(&expected, None).is_err());
        let mut moved = expected.clone();
        moved.geometry.x = -1800.;
        assert!(ensure_display(&expected, Some(&moved)).is_err());
        let mut resized = expected.clone();
        resized.pixel_width = 1920;
        assert!(ensure_display(&expected, Some(&resized)).is_err());
        let mut replaced = expected.clone();
        replaced.id = "replacement".into();
        assert!(ensure_display(&expected, Some(&replaced)).is_err());
    }
    #[test]
    fn thumbnail_coordinates_map_to_negative_and_scaled_desktop_coordinates() {
        let left = display("left", -1920., -1080., false);
        assert_eq!(
            screen_point(&left.geometry, 0, 0, 1600, 900),
            (-1920., -1080.)
        );
        assert_eq!(
            screen_point(&left.geometry, 800, 450, 1600, 900),
            (-960., -540.)
        );
        let windows = Geometry {
            x: 1920.,
            y: -200.,
            width: 2560.,
            height: 1440.,
        };
        assert_eq!(screen_point(&windows, 800, 450, 1600, 900), (3200., 520.));
    }
}
