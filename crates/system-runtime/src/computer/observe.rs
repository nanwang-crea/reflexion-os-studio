use super::*;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Observe {
    window_id: Option<String>,
    display_id: Option<String>,
}
pub(super) fn capture(
    state: &mut DesktopState,
    input: &Request,
    cancel: &AtomicBool,
) -> Result<Value, OpError> {
    let args: Observe = serde_json::from_str(&input.args_json)
        .map_err(|_| error("invalid_request", "Invalid observation parameters"))?;
    if args
        .window_id
        .as_ref()
        .is_some_and(|id| id.is_empty() || id.len() > 128)
        || args
            .display_id
            .as_ref()
            .is_some_and(|id| id.is_empty() || id.len() > 128)
    {
        return Err(error("invalid_request", "Invalid window or display ID"));
    }
    platform::verify_focus(args.window_id.as_deref())?;
    let window_geometry = args
        .window_id
        .as_deref()
        .map(platform::window_geometry)
        .transpose()?;
    let display =
        platform::observation_display(args.display_id.as_deref(), window_geometry.as_ref())?;
    state.owner = Some(input.run_id.clone());
    state.owner_expires = now() + TTL;
    let mut capture = platform::capture_display(display.as_ref(), cancel)?;
    platform::check_cancel(cancel)?;
    platform::verify_window(args.window_id.as_deref(), window_geometry.as_ref())?;
    platform::verify_target_on_display(window_geometry.as_ref(), &capture.geometry)?;
    platform::verify_display(display.as_ref())?;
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
        let (w, h) = (capture.image.width() / 2, capture.image.height() / 2);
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
        display: display.clone(),
        window_id: args.window_id.clone(),
        window_geometry,
    });
    state.owner_expires = expires;
    let mut result = json!({"observationId":id,"expiresAt":expires,"width":width,"height":height,"platform":platform::NAME,"image":{"mimeType":"image/png","base64":base64::engine::general_purpose::STANDARD.encode(bytes.into_inner())}});
    if let Some(display) = display {
        result["displayId"] = json!(display.id);
    }
    if let Some(window_id) = args.window_id {
        result["windowId"] = json!(window_id);
    }
    Ok(result)
}
