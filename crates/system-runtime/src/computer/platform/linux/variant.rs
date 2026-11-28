//! Owned, type-checked GVariant values. Text parsing is restricted to our own
//! protocol templates; untrusted strings are never interpolated into variants.
use super::super::{error, OpError};
use super::api::{Api, Ptr};
use std::{
    ffi::{CStr, CString},
    ptr,
};
pub struct Variant {
    pub raw: Ptr,
    api: &'static Api,
}
// GVariant is immutable and its reference count is thread safe.
unsafe impl Send for Variant {}
impl Variant {
    pub fn owned(raw: Ptr, api: &'static Api) -> Result<Self, OpError> {
        if raw.is_null() {
            Err(error("portal_protocol_error", "Missing Portal value"))
        } else {
            Ok(Self { raw, api })
        }
    }
    pub fn parse(api: &'static Api, text: &str) -> Result<Self, OpError> {
        let text =
            CString::new(text).map_err(|_| error("invalid_request", "Invalid Portal arguments"))?;
        let mut err = ptr::null_mut();
        let raw = unsafe {
            (api.glib.g_variant_parse)(
                ptr::null(),
                text.as_ptr(),
                ptr::null(),
                ptr::null_mut(),
                &mut err,
            )
        };
        api.clear_error(err);
        Self::owned(raw, api)
    }
    pub fn is(&self, ty: &CStr) -> bool {
        unsafe { (self.api.glib.g_variant_is_of_type)(self.raw, ty.as_ptr()) != 0 }
    }
    pub fn require(&self, ty: &CStr) -> Result<(), OpError> {
        if self.is(ty) {
            Ok(())
        } else {
            Err(error(
                "portal_protocol_error",
                "Unexpected Portal value type",
            ))
        }
    }
    pub fn len(&self) -> usize {
        unsafe { (self.api.glib.g_variant_n_children)(self.raw) }
    }
    pub fn child(&self, index: usize) -> Result<Self, OpError> {
        if index >= self.len() {
            return Err(error("portal_protocol_error", "Missing Portal field"));
        }
        Self::owned(
            unsafe { (self.api.glib.g_variant_get_child_value)(self.raw, index) },
            self.api,
        )
    }
    pub fn lookup(&self, key: &CStr, ty: &CStr) -> Result<Self, OpError> {
        self.require(c"a{sv}")?;
        Self::owned(
            unsafe { (self.api.glib.g_variant_lookup_value)(self.raw, key.as_ptr(), ty.as_ptr()) },
            self.api,
        )
    }
    pub fn string(&self) -> Result<String, OpError> {
        if !self.is(c"s") && !self.is(c"o") {
            return Err(error("portal_protocol_error", "Expected string"));
        }
        Ok(unsafe {
            CStr::from_ptr((self.api.glib.g_variant_get_string)(
                self.raw,
                ptr::null_mut(),
            ))
        }
        .to_string_lossy()
        .into_owned())
    }
    pub fn uint(&self) -> Result<u32, OpError> {
        self.require(c"u")?;
        Ok(unsafe { (self.api.glib.g_variant_get_uint32)(self.raw) })
    }
    pub fn uint64(&self) -> Result<u64, OpError> {
        self.require(c"t")?;
        Ok(unsafe { (self.api.glib.g_variant_get_uint64)(self.raw) })
    }
    pub fn int(&self) -> Result<i32, OpError> {
        self.require(c"i")?;
        Ok(unsafe { (self.api.glib.g_variant_get_int32)(self.raw) })
    }
    pub fn handle(&self) -> Result<i32, OpError> {
        self.require(c"h")?;
        Ok(unsafe { (self.api.glib.g_variant_get_handle)(self.raw) })
    }
}
impl Drop for Variant {
    fn drop(&mut self) {
        unsafe { (self.api.glib.g_variant_unref)(self.raw) }
    }
}
pub fn object_path(value: &str) -> Result<String, OpError> {
    if value.starts_with('/')
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'/')
    {
        Ok(format!("objectpath '{value}'"))
    } else {
        Err(error("portal_protocol_error", "Invalid Portal object path"))
    }
}
