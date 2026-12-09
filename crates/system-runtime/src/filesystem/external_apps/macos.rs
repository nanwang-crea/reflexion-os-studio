use std::{
    env, fs,
    path::{Path, PathBuf},
};

use core_foundation::{
    array::{CFArray, CFArrayRef},
    base::TCFType,
    bundle::{CFBundle, CFBundleGetIdentifier},
    error::CFErrorRef,
    string::{CFString, CFStringRef},
    url::CFURL,
};

use super::{quiet_command, Editor};

#[link(name = "CoreServices", kind = "framework")]
extern "C" {
    fn LSCopyApplicationURLsForBundleIdentifier(
        bundle_identifier: CFStringRef,
        error: *mut CFErrorRef,
    ) -> CFArrayRef;
}

fn bundle(editor: Editor) -> &'static str {
    match editor {
        Editor::Word => "com.microsoft.Word",
        Editor::Cursor => "com.todesktop.230313mzl4w4u92",
        Editor::Idea => "com.jetbrains.intellij",
        Editor::Vscode => "com.microsoft.VSCode",
    }
}

fn registered_app(id: &CFString) -> Option<PathBuf> {
    // Launch Services returns an owned array in application preference order.
    unsafe {
        let urls = LSCopyApplicationURLsForBundleIdentifier(
            id.as_concrete_TypeRef(),
            std::ptr::null_mut(),
        );
        if urls.is_null() {
            return None;
        }
        CFArray::<CFURL>::wrap_under_create_rule(urls)
            .iter()
            .filter_map(|url| url.to_path())
            .find(|path| path.is_dir())
    }
}

fn bundle_matches(path: &Path, id: &CFString) -> Option<()> {
    let app = CFBundle::new(CFURL::from_path(path, true)?)?;
    // Get-rule identifier belongs to this bundle and is nullable.
    let raw = unsafe { CFBundleGetIdentifier(app.as_concrete_TypeRef()) };
    if raw.is_null() {
        return None;
    }
    (unsafe { CFString::wrap_under_get_rule(raw) } == *id).then_some(())
}

fn application(editor: Editor) -> Option<PathBuf> {
    let id = CFString::new(bundle(editor));
    registered_app(&id).or_else(|| {
        let user_apps = env::var_os("HOME")
            .map(PathBuf::from)
            .filter(|home| home.is_absolute())
            .map(|home| home.join("Applications"));
        // Some host environments lack a usable Launch Services registry.
        // Check the normal install directories, matching IDs even after renames.
        std::iter::once(PathBuf::from("/Applications"))
            .chain(user_apps)
            .filter_map(|directory| fs::read_dir(directory).ok())
            .flatten()
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .filter(|path| path.extension().is_some_and(|ext| ext == "app"))
            .find(|path| bundle_matches(path, &id).is_some())
    })
}

pub(in super::super) fn installed(editor: Editor) -> bool {
    application(editor).is_some()
}

pub(in super::super) fn open(editor: Editor, file: &Path) -> Result<(), String> {
    let app = application(editor).ok_or("未找到该应用，请检查是否已安装")?;
    let status = quiet_command(Path::new("/usr/bin/open"))
        .arg("-a")
        .arg(app)
        .arg("--")
        .arg(file)
        .status()
        .map_err(|error| format!("无法启动应用：{error}"))?;
    if !status.success() {
        return Err("应用未能打开该文件".into());
    }
    Ok(())
}
