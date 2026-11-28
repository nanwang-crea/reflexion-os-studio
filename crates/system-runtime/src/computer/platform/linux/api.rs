//! Narrow C ABI boundary. Libraries stay loaded for the process lifetime because
//! GLib/GStreamer register global types and may retain internal worker threads.
use super::super::{error, OpError};
use libloading::Library;
use std::{
    ffi::{c_char, c_int, c_void},
    sync::OnceLock,
};
pub type Ptr = *mut c_void;
pub type Str = *const c_char;
pub type Signal = unsafe extern "C" fn(Ptr, Str, Str, Str, Str, Ptr, Ptr);
pub type Destroy = unsafe extern "C" fn(Ptr);
macro_rules! api {
    ($name:ident, $lib:literal, {$($field:ident: $ty:ty),* $(,)?}) => {
        pub struct $name { $(pub $field: $ty,)* _library: Library }
        impl $name {
            unsafe fn load() -> Result<Self, libloading::Error> {
                let library = Library::new($lib)?;
                Ok(Self { $($field: *library.get::<$ty>(concat!(stringify!($field), "\0").as_bytes())?,)* _library: library })
            }
        }
    }
}
api!(Glib, "libglib-2.0.so.0", {
    g_variant_parse: unsafe extern "C" fn(Str, Str, Str, *mut Str, *mut Ptr) -> Ptr,
    g_variant_unref: unsafe extern "C" fn(Ptr),
    g_variant_ref: unsafe extern "C" fn(Ptr) -> Ptr,
    g_variant_is_of_type: unsafe extern "C" fn(Ptr, Str) -> c_int,
    g_variant_get_child_value: unsafe extern "C" fn(Ptr, usize) -> Ptr,
    g_variant_n_children: unsafe extern "C" fn(Ptr) -> usize,
    g_variant_lookup_value: unsafe extern "C" fn(Ptr, Str, Str) -> Ptr,
    g_variant_get_string: unsafe extern "C" fn(Ptr, *mut usize) -> Str,
    g_variant_get_uint32: unsafe extern "C" fn(Ptr) -> u32,
    g_variant_get_uint64: unsafe extern "C" fn(Ptr) -> u64,
    g_variant_get_int32: unsafe extern "C" fn(Ptr) -> i32,
    g_variant_get_handle: unsafe extern "C" fn(Ptr) -> i32,
    g_error_free: unsafe extern "C" fn(Ptr),
    g_main_context_new: unsafe extern "C" fn() -> Ptr,
    g_main_context_ref: unsafe extern "C" fn(Ptr) -> Ptr,
    g_main_context_unref: unsafe extern "C" fn(Ptr),
    g_main_context_acquire: unsafe extern "C" fn(Ptr) -> c_int,
    g_main_context_release: unsafe extern "C" fn(Ptr),
    g_main_context_push_thread_default: unsafe extern "C" fn(Ptr),
    g_main_context_pop_thread_default: unsafe extern "C" fn(Ptr),
    g_main_context_iteration: unsafe extern "C" fn(Ptr, c_int) -> c_int,
});
api!(Object, "libgobject-2.0.so.0", {
    g_object_unref: unsafe extern "C" fn(Ptr),
    g_object_set: unsafe extern "C" fn(Ptr, Str, ...),
    g_object_class_find_property: unsafe extern "C" fn(Ptr, Str) -> Ptr,
});
api!(Gio, "libgio-2.0.so.0", {
    g_bus_get_sync: unsafe extern "C" fn(c_int, Ptr, *mut Ptr) -> Ptr,
    g_dbus_connection_get_unique_name: unsafe extern "C" fn(Ptr) -> Str,
    g_dbus_connection_call_sync: unsafe extern "C" fn(Ptr, Str, Str, Str, Str, Ptr, Str, c_int, c_int, Ptr, *mut Ptr) -> Ptr,
    g_dbus_connection_call_with_unix_fd_list_sync: unsafe extern "C" fn(Ptr, Str, Str, Str, Str, Ptr, Str, c_int, c_int, Ptr, *mut Ptr, Ptr, *mut Ptr) -> Ptr,
    g_unix_fd_list_get: unsafe extern "C" fn(Ptr, c_int, *mut Ptr) -> c_int,
    g_dbus_connection_signal_subscribe: unsafe extern "C" fn(Ptr, Str, Str, Str, Str, Str, c_int, Signal, Ptr, Destroy) -> u32,
    g_dbus_connection_signal_unsubscribe: unsafe extern "C" fn(Ptr, u32),
});
api!(Gst, "libgstreamer-1.0.so.0", {
    gst_element_factory_find: unsafe extern "C" fn(Str) -> Ptr,
    gst_init_check: unsafe extern "C" fn(Ptr, Ptr, *mut Ptr) -> c_int,
    gst_structure_new_from_string: unsafe extern "C" fn(Str) -> Ptr,
    gst_structure_free: unsafe extern "C" fn(Ptr),
    gst_parse_launch: unsafe extern "C" fn(Str, *mut Ptr) -> Ptr,
    gst_bin_get_by_name: unsafe extern "C" fn(Ptr, Str) -> Ptr,
    gst_element_set_state: unsafe extern "C" fn(Ptr, c_int) -> c_int,
    gst_object_unref: unsafe extern "C" fn(Ptr),
    gst_sample_get_buffer: unsafe extern "C" fn(Ptr) -> Ptr,
    gst_buffer_get_size: unsafe extern "C" fn(Ptr) -> usize,
    gst_buffer_extract: unsafe extern "C" fn(Ptr, usize, Ptr, usize) -> usize,
    gst_mini_object_unref: unsafe extern "C" fn(Ptr),
});
api!(App, "libgstapp-1.0.so.0", {
    gst_app_sink_try_pull_sample: unsafe extern "C" fn(Ptr, u64) -> Ptr,
});
pub struct Api {
    pub glib: Glib,
    pub object: Object,
    pub gio: Gio,
    pub gst: Gst,
    pub app: App,
}
impl Api {
    pub fn get() -> Result<&'static Self, OpError> {
        static API: OnceLock<Result<Api, ()>> = OnceLock::new();
        API.get_or_init(|| unsafe {
            (|| {
                Ok(Self { glib: Glib::load()?, object: Object::load()?, gio: Gio::load()?, gst: Gst::load()?, app: App::load()? })
            })().map_err(|_: libloading::Error| ())
        }).as_ref().map_err(|_| error("portal_backend_unavailable", "Install GLib/GIO, GStreamer, PipeWire source, PNG encoder and a RemoteDesktop Portal backend"))
    }
    pub fn clear_error(&self, err: Ptr) {
        if !err.is_null() {
            unsafe { (self.glib.g_error_free)(err) }
        }
    }
}
