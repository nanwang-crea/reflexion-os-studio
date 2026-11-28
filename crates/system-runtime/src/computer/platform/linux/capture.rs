use super::super::{dimensions, error, Capture, OpError};
use super::{
    api::{Api, Ptr},
    portal::Session,
};
use std::{
    ffi::CString,
    os::fd::AsRawFd,
    ptr,
    sync::atomic::AtomicBool,
    time::{Duration, Instant},
};
struct Pipeline {
    api: &'static Api,
    raw: Ptr,
}
impl Drop for Pipeline {
    fn drop(&mut self) {
        unsafe {
            (self.api.gst.gst_element_set_state)(self.raw, 1); // GST_STATE_NULL
            (self.api.gst.gst_object_unref)(self.raw);
        }
    }
}
struct Object {
    api: &'static Api,
    raw: Ptr,
}
impl Drop for Object {
    fn drop(&mut self) {
        if !self.raw.is_null() {
            unsafe { (self.api.gst.gst_object_unref)(self.raw) }
        }
    }
}
struct Sample {
    api: &'static Api,
    raw: Ptr,
}
impl Drop for Sample {
    fn drop(&mut self) {
        unsafe { (self.api.gst.gst_mini_object_unref)(self.raw) }
    }
}
impl Session {
    pub fn capture(&mut self, cancel: &AtomicBool) -> Result<Capture, OpError> {
        self.check(cancel)?;
        // A destroyed pipeline also destroys its PipeWire client. Reopen the
        // authorized remote instead of reusing a socket with old protocol state.
        self.open_remote()?;
        self.check(cancel)?;
        let api = self.bus.api;
        let mut err = ptr::null_mut();
        let initialized =
            unsafe { (api.gst.gst_init_check)(ptr::null_mut(), ptr::null_mut(), &mut err) };
        api.clear_error(err);
        if initialized == 0 {
            return Err(error(
                "portal_backend_unavailable",
                "GStreamer initialization failed",
            ));
        }
        let mut err = ptr::null_mut();
        let raw = unsafe {
            (api.gst.gst_parse_launch)(c"pipewiresrc name=source num-buffers=1 ! videoconvert ! video/x-raw,format=RGBA ! pngenc ! appsink name=sink sync=false max-buffers=1 drop=true".as_ptr(), &mut err)
        };
        let failed = !err.is_null();
        api.clear_error(err);
        if raw.is_null() {
            return Err(error(
                "portal_backend_unavailable",
                "Install GStreamer PipeWire and PNG plugins",
            ));
        }
        let pipeline = Pipeline { api, raw };
        if failed {
            return Err(error(
                "portal_backend_unavailable",
                "Incomplete GStreamer capture pipeline",
            ));
        }
        let source = Object {
            api,
            raw: unsafe { (api.gst.gst_bin_get_by_name)(pipeline.raw, c"source".as_ptr()) },
        };
        let sink = Object {
            api,
            raw: unsafe { (api.gst.gst_bin_get_by_name)(pipeline.raw, c"sink".as_ptr()) },
        };
        if source.raw.is_null() || sink.raw.is_null() {
            return Err(error("capture_failed", "Missing capture pipeline element"));
        }
        let fd = self
            .fd
            .as_ref()
            .ok_or_else(|| error("portal_session_closed", "PipeWire remote closed"))?
            .as_raw_fd();
        let node = CString::new(self.node.to_string()).unwrap();
        unsafe {
            (api.object.g_object_set)(
                source.raw,
                c"fd".as_ptr(),
                fd,
                c"path".as_ptr(),
                node.as_ptr(),
                ptr::null::<i8>(),
            );
            if let Some(serial) = self.serial {
                // GTypeInstance's first ABI field is its GTypeClass pointer.
                let class = *source.raw.cast::<Ptr>();
                if (api.object.g_object_class_find_property)(class, c"target-object".as_ptr())
                    .is_null()
                {
                    let properties =
                        CString::new(format!("props,target.object=(string){serial}")).unwrap();
                    let structure = (api.gst.gst_structure_new_from_string)(properties.as_ptr());
                    if structure.is_null() {
                        return Err(error("capture_failed", "Invalid stream properties"));
                    }
                    (api.object.g_object_set)(
                        source.raw,
                        c"stream-properties".as_ptr(),
                        structure,
                        ptr::null::<i8>(),
                    );
                    (api.gst.gst_structure_free)(structure);
                } else {
                    let serial = CString::new(serial.to_string()).unwrap();
                    (api.object.g_object_set)(
                        source.raw,
                        c"target-object".as_ptr(),
                        serial.as_ptr(),
                        ptr::null::<i8>(),
                    );
                }
            }
            if (api.gst.gst_element_set_state)(pipeline.raw, 4) == 0 {
                return Err(error("capture_failed", "PipeWire capture could not start"));
            }
        }
        let deadline = Instant::now() + Duration::from_secs(8);
        loop {
            self.check(cancel)?;
            if Instant::now() >= deadline {
                return Err(error(
                    "portal_capture_timeout",
                    "No frame from authorized display",
                ));
            }
            let raw = unsafe { (api.app.gst_app_sink_try_pull_sample)(sink.raw, 25_000_000) };
            if raw.is_null() {
                std::thread::sleep(Duration::from_millis(2));
                continue;
            }
            let sample = Sample { api, raw };
            let buffer = unsafe { (api.gst.gst_sample_get_buffer)(sample.raw) };
            if buffer.is_null() {
                return Err(error("capture_failed", "Missing captured frame"));
            }
            let size = unsafe { (api.gst.gst_buffer_get_size)(buffer) };
            if !(24..=24 * 1024 * 1024).contains(&size) {
                return Err(error(
                    "capture_too_large",
                    "Captured PNG exceeds size limit",
                ));
            }
            let mut bytes = vec![0u8; size];
            if unsafe { (api.gst.gst_buffer_extract)(buffer, 0, bytes.as_mut_ptr().cast(), size) }
                != size
            {
                return Err(error("capture_failed", "Incomplete captured frame"));
            }
            let (width, height) = png_dimensions(&bytes)?;
            let image = image::load_from_memory_with_format(&bytes, image::ImageFormat::Png)
                .map_err(|_| error("capture_failed", "Invalid captured PNG"))?
                .to_rgba8();
            if image.dimensions() != (width, height) {
                return Err(error("capture_failed", "Captured dimensions changed"));
            }
            self.check(cancel)?;
            self.pixel_size = Some((width, height));
            return Ok(Capture {
                image,
                geometry: self.geometry.clone(),
            });
        }
    }
}
pub fn png_dimensions(bytes: &[u8]) -> Result<(u32, u32), OpError> {
    if bytes.len() < 24 || &bytes[..8] != b"\x89PNG\r\n\x1a\n" || &bytes[12..16] != b"IHDR" {
        return Err(error("capture_failed", "Invalid captured PNG header"));
    }
    let width = u32::from_be_bytes(bytes[16..20].try_into().unwrap());
    let height = u32::from_be_bytes(bytes[20..24].try_into().unwrap());
    dimensions(width, height)?;
    Ok((width, height))
}
