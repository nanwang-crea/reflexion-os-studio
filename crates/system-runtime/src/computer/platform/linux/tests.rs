use super::{
    capture::png_dimensions,
    mapping::{character, coordinates, keysym},
    variant::object_path,
};
#[test]
fn scales_thumbnail_coordinates_to_portal_logical_stream() {
    assert_eq!(
        coordinates(400, 225, 1600, 900, 1920., 1080.).unwrap(),
        (480., 270.)
    );
    assert_eq!(
        coordinates(800, 450, 1600, 900, 1280., 720.).unwrap(),
        (640., 360.)
    );
    assert!(coordinates(1600, 0, 1600, 900, 1920., 1080.).is_err());
    assert!(coordinates(0, 0, 0, 900, 1920., 1080.).is_err());
    assert!(coordinates(0, 0, 1600, 900, f64::NAN, 1080.).is_err());
}
#[test]
fn maps_unicode_and_modifiers_to_xkb_keysyms() {
    assert_eq!(character('中'), 0x01004e2d);
    assert_eq!(character('a'), 97);
    assert_eq!(character('\n'), 0xff0d);
    assert_eq!(keysym("Control").unwrap(), 0xffe3);
    assert_eq!(keysym("Meta").unwrap(), 0xffeb);
    assert!(keysym("Unknown").is_err());
}
#[test]
fn validates_png_header_before_decoding_or_allocating_pixels() {
    let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    bytes.extend(1920u32.to_be_bytes());
    bytes.extend(1080u32.to_be_bytes());
    assert_eq!(png_dimensions(&bytes).unwrap(), (1920, 1080));
    bytes[16..20].copy_from_slice(&9000u32.to_be_bytes());
    assert!(png_dimensions(&bytes).is_err());
    assert!(png_dimensions(b"invalid").is_err());
}
#[test]
fn rejects_portal_path_variant_injection() {
    assert!(object_path("/org/freedesktop/portal/desktop/session/1_2/reflexion_1").is_ok());
    assert!(object_path("/bad', uint32 1").is_err());
    assert!(object_path("relative").is_err());
}
// CI exercises real GLib/GStreamer ABI and serialization without opening a
// session bus, requesting screen access or emitting any input events.
#[cfg(target_os = "linux")]
#[test]
fn native_variants_and_capture_plugins_load() {
    use super::{api::Api, variant::Variant};
    let api = Api::get().expect("Linux CI must install native desktop libraries");
    for (text, ty) in [
        ("({'handle_token': <'test'>},)", c"(a{sv})"),
        ("(objectpath '/test', {'types': <uint32 3>},)", c"(oa{sv})"),
        (
            "(objectpath '/test', '', {'handle_token': <'test'>},)",
            c"(osa{sv})",
        ),
        (
            "(objectpath '/test', @a{sv} {}, uint32 1, double 1.5, double 2)",
            c"(oa{sv}udd)",
        ),
        (
            "(objectpath '/test', @a{sv} {}, int32 272, uint32 1)",
            c"(oa{sv}iu)",
        ),
    ] {
        Variant::parse(api, text).unwrap().require(ty).unwrap();
    }
    let response = Variant::parse(
        api,
        "(uint32 0, {'devices': <uint32 3>, 'streams': <[(uint32 42, {'size': <(1920, 1080)>})]>})",
    )
    .unwrap();
    response.require(c"(ua{sv})").unwrap();
    assert_eq!(
        response
            .child(1)
            .unwrap()
            .lookup(c"devices", c"u")
            .unwrap()
            .uint()
            .unwrap(),
        3
    );
    let mut err = std::ptr::null_mut();
    unsafe {
        assert_ne!(
            (api.gst.gst_init_check)(std::ptr::null_mut(), std::ptr::null_mut(), &mut err),
            0
        );
        api.clear_error(err);
        err = std::ptr::null_mut();
        let pipeline = (api.gst.gst_parse_launch)(
            c"pipewiresrc ! videoconvert ! pngenc ! appsink".as_ptr(),
            &mut err,
        );
        let valid = !pipeline.is_null() && err.is_null();
        api.clear_error(err);
        if !pipeline.is_null() {
            (api.gst.gst_object_unref)(pipeline);
        }
        assert!(valid, "Required capture plugins missing");
    }
}
