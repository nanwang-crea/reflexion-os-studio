use super::*;
use std::ffi::c_void;
type Handle = *mut c_void;
#[repr(C)]
struct Header {
    size: u32,
    width: i32,
    height: i32,
    planes: u16,
    bits: u16,
    compression: u32,
    image_size: u32,
    xppm: i32,
    yppm: i32,
    used: u32,
    important: u32,
}
#[repr(C)]
struct Info {
    header: Header,
    colors: [u32; 1],
}
#[link(name = "user32")]
extern "system" {
    fn GetDC(window: Handle) -> Handle;
    fn ReleaseDC(window: Handle, dc: Handle) -> i32;
    fn GetSystemMetrics(index: i32) -> i32;
    fn SetThreadDpiAwarenessContext(context: isize) -> isize;
}
#[link(name = "gdi32")]
extern "system" {
    fn CreateCompatibleDC(dc: Handle) -> Handle;
    fn CreateCompatibleBitmap(dc: Handle, width: i32, height: i32) -> Handle;
    fn SelectObject(dc: Handle, object: Handle) -> Handle;
    fn BitBlt(
        dest: Handle,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        src: Handle,
        sx: i32,
        sy: i32,
        rop: u32,
    ) -> i32;
    fn GetDIBits(
        dc: Handle,
        bitmap: Handle,
        start: u32,
        lines: u32,
        bits: *mut c_void,
        info: *mut Info,
        usage: u32,
    ) -> i32;
    fn DeleteObject(object: Handle) -> i32;
    fn DeleteDC(dc: Handle) -> i32;
}
pub fn geometry() -> Result<Geometry, OpError> {
    unsafe {
        SetThreadDpiAwarenessContext(-4);
        let (w, h) = (GetSystemMetrics(0), GetSystemMetrics(1));
        dimensions(w as u32, h as u32)?;
        Ok(Geometry {
            x: 0.,
            y: 0.,
            width: w as f64,
            height: h as f64,
        })
    }
}
struct Resources {
    screen: Handle,
    memory: Handle,
    bitmap: Handle,
}
impl Drop for Resources {
    fn drop(&mut self) {
        unsafe {
            if !self.bitmap.is_null() {
                DeleteObject(self.bitmap);
            }
            if !self.memory.is_null() {
                DeleteDC(self.memory);
            }
            if !self.screen.is_null() {
                ReleaseDC(std::ptr::null_mut(), self.screen);
            }
        }
    }
}
pub fn capture(cancel: &AtomicBool) -> Result<Capture, OpError> {
    check_cancel(cancel)?;
    let geometry = geometry()?;
    let (w, h) = (geometry.width as i32, geometry.height as i32);
    unsafe {
        let mut r = Resources {
            screen: GetDC(std::ptr::null_mut()),
            memory: std::ptr::null_mut(),
            bitmap: std::ptr::null_mut(),
        };
        if r.screen.is_null() {
            return Err(error("capture_failed", "No interactive desktop DC"));
        }
        r.memory = CreateCompatibleDC(r.screen);
        r.bitmap = CreateCompatibleBitmap(r.screen, w, h);
        if r.memory.is_null() || r.bitmap.is_null() {
            return Err(error("capture_failed", "Cannot allocate capture surface"));
        }
        let old = SelectObject(r.memory, r.bitmap);
        let copied = BitBlt(
            r.memory,
            0,
            0,
            w,
            h,
            r.screen,
            0,
            0,
            0x00CC0020 | 0x40000000,
        );
        SelectObject(r.memory, old);
        if copied == 0 {
            return Err(error("capture_failed", "Desktop capture failed"));
        }
        let mut pixels = vec![0u8; w as usize * h as usize * 4];
        let mut info = Info {
            header: Header {
                size: 40,
                width: w,
                height: -h,
                planes: 1,
                bits: 32,
                compression: 0,
                image_size: 0,
                xppm: 0,
                yppm: 0,
                used: 0,
                important: 0,
            },
            colors: [0],
        };
        if GetDIBits(
            r.screen,
            r.bitmap,
            0,
            h as u32,
            pixels.as_mut_ptr().cast(),
            &mut info,
            0,
        ) != h
        {
            return Err(error("capture_failed", "Incomplete screenshot"));
        }
        for p in pixels.chunks_exact_mut(4) {
            p.swap(0, 2);
            p[3] = 255;
        }
        let image = RgbaImage::from_raw(w as u32, h as u32, pixels)
            .ok_or_else(|| error("capture_failed", "Invalid capture dimensions"))?;
        Ok(Capture { image, geometry })
    }
}
