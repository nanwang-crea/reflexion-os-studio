use super::*;
use core_foundation::{
    base::{CFType, CFTypeRef, TCFType},
    string::CFString,
};
use std::ptr;
#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXUIElementGetTypeID() -> usize;
    pub fn AXIsProcessTrusted() -> bool;
    fn AXUIElementCreateApplication(pid: i32) -> CFTypeRef;
    fn AXUIElementCreateSystemWide() -> CFTypeRef;
    fn AXUIElementCopyAttributeValue(
        element: CFTypeRef,
        attribute: CFTypeRef,
        value: *mut CFTypeRef,
    ) -> i32;
    fn AXUIElementSetAttributeValue(
        element: CFTypeRef,
        attribute: CFTypeRef,
        value: CFTypeRef,
    ) -> i32;
    fn AXUIElementPerformAction(element: CFTypeRef, action: CFTypeRef) -> i32;
    fn AXUIElementSetMessagingTimeout(element: CFTypeRef, timeout: f32) -> i32;
}
pub fn trusted() -> Result<(), OpError> {
    if unsafe { AXIsProcessTrusted() } {
        Ok(())
    } else {
        Err(error(
            "input_permission_required",
            "Enable Accessibility for ReflexionOS Studio",
        ))
    }
}
pub fn app(pid: i32) -> CFType {
    unsafe { CFType::wrap_under_create_rule(AXUIElementCreateApplication(pid)) }
}
pub fn system() -> CFType {
    unsafe { CFType::wrap_under_create_rule(AXUIElementCreateSystemWide()) }
}
pub fn attribute(element: &CFType, name: &str) -> Result<CFType, OpError> {
    if element.type_of() != unsafe { AXUIElementGetTypeID() } {
        return Err(error("window_unavailable", "Invalid accessibility element"));
    }
    let key = CFString::new(name);
    let mut value = ptr::null();
    unsafe {
        AXUIElementSetMessagingTimeout(element.as_CFTypeRef(), 0.15);
    }
    if unsafe {
        AXUIElementCopyAttributeValue(element.as_CFTypeRef(), key.as_CFTypeRef(), &mut value)
    } != 0
        || value.is_null()
    {
        return Err(error(
            "window_unavailable",
            "Window information unavailable; refresh the window list",
        ));
    }
    Ok(unsafe { CFType::wrap_under_create_rule(value) })
}
pub fn set(element: &CFType, name: &str, value: &CFType) -> Result<(), OpError> {
    unsafe {
        AXUIElementSetMessagingTimeout(element.as_CFTypeRef(), 0.5);
    }
    if unsafe {
        AXUIElementSetAttributeValue(
            element.as_CFTypeRef(),
            CFString::new(name).as_CFTypeRef(),
            value.as_CFTypeRef(),
        )
    } != 0
    {
        return Err(error(
            "window_focus_denied",
            "System did not allow focusing this window; switch manually",
        ));
    }
    Ok(())
}
pub fn raise(element: &CFType) -> Result<(), OpError> {
    unsafe {
        AXUIElementSetMessagingTimeout(element.as_CFTypeRef(), 0.5);
    }
    if unsafe {
        AXUIElementPerformAction(
            element.as_CFTypeRef(),
            CFString::new("AXRaise").as_CFTypeRef(),
        )
    } != 0
    {
        return Err(error(
            "window_focus_denied",
            "Window cannot be raised; switch manually",
        ));
    }
    Ok(())
}

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXValueGetTypeID() -> usize;
    fn AXValueGetValue(value: CFTypeRef, kind: u32, result: *mut std::ffi::c_void) -> bool;
}
pub fn frame(element: &CFType) -> Result<Geometry, OpError> {
    let position = attribute(element, "AXPosition")?;
    let size = attribute(element, "AXSize")?;
    if position.type_of() != unsafe { AXValueGetTypeID() }
        || size.type_of() != unsafe { AXValueGetTypeID() }
    {
        return Err(error("window_unavailable", "Window bounds unavailable"));
    }
    let mut point = CGPoint::new(0., 0.);
    let mut dimensions = CGSize::new(0., 0.);
    if !unsafe {
        AXValueGetValue(
            position.as_CFTypeRef(),
            1,
            (&mut point as *mut CGPoint).cast(),
        )
    } || !unsafe {
        AXValueGetValue(
            size.as_CFTypeRef(),
            2,
            (&mut dimensions as *mut CGSize).cast(),
        )
    } {
        return Err(error("window_unavailable", "Window bounds unavailable"));
    }
    Ok(Geometry {
        x: point.x,
        y: point.y,
        width: dimensions.width,
        height: dimensions.height,
    })
}
