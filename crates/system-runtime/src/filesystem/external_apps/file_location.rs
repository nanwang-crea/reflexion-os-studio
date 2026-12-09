use std::{path::Path, process::Command};

use serde::Deserialize;
use serde_json::{json, Value};

use super::{existing_file, platform::quiet_command};
use crate::protocol::{workspace_root, OpError};

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Action {
    Terminal,
    Reveal,
    CopyPath,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    workspace_root: String,
    path: String,
    action: Action,
}

pub(crate) fn location(params: Value) -> Result<Value, OpError> {
    let request: Request = serde_json::from_value(params)
        .map_err(|error| OpError::new("invalid_request", error.to_string()))?;
    let root = workspace_root(&request.workspace_root)?;
    let file = existing_file(&root, &request.path)
        .map_err(|error| OpError::new("invalid_request", error))?;
    #[cfg(target_os = "windows")]
    let file = super::platform::windows_app_path(&file);

    let run = |result: Result<(), String>| {
        result
            .map(|()| json!({ "absolutePath": null }))
            .map_err(|error| OpError::new("app_open_failed", error))
    };
    match request.action {
        Action::CopyPath => {
            let absolute_path = file
                .to_str()
                .ok_or_else(|| OpError::new("invalid_request", "文件路径无法复制为文本".into()))?;
            Ok(json!({ "absolutePath": absolute_path }))
        }
        Action::Reveal => run(reveal(&file)),
        Action::Terminal => run(file
            .parent()
            .ok_or_else(|| "无法定位文件所在目录".into())
            .and_then(terminal)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copy_path_returns_absolute_file_and_rejects_invalid_targets() {
        let root =
            std::env::temp_dir().join(format!("reflexion-native-location-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let file = root.join("含 空格.ts");
        std::fs::write(&file, []).unwrap();
        let expected = file.canonicalize().unwrap();
        #[cfg(target_os = "windows")]
        let expected = super::super::platform::windows_app_path(&expected);
        let params =
            |path: &str| json!({ "workspaceRoot": root, "path": path, "action": "copy_path" });
        assert_eq!(
            location(params("含 空格.ts")).unwrap()["absolutePath"],
            expected.to_str().unwrap()
        );
        assert!(location(params("../escape.ts")).is_err());
        assert!(location(params(".")).is_err());
        assert!(location(params("missing.ts")).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[cfg(target_os = "macos")]
fn dispatch(command: &mut Command) -> Result<(), String> {
    let status = command.status().map_err(|error| error.to_string())?;
    status
        .success()
        .then_some(())
        .ok_or_else(|| "系统未能打开请求的窗口".into())
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
fn launch(command: &mut Command) -> Result<(), String> {
    let mut child = command.spawn().map_err(|error| error.to_string())?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(target_os = "macos")]
fn reveal(file: &Path) -> Result<(), String> {
    dispatch(
        quiet_command(Path::new("/usr/bin/open"))
            .arg("-R")
            .arg(file),
    )
}

#[cfg(target_os = "macos")]
fn terminal(directory: &Path) -> Result<(), String> {
    dispatch(
        quiet_command(Path::new("/usr/bin/open"))
            .args(["-b", "com.apple.Terminal", "--"])
            .arg(directory),
    )
}

#[cfg(target_os = "windows")]
fn system_root() -> Result<std::path::PathBuf, String> {
    std::env::var_os("SystemRoot")
        .map(std::path::PathBuf::from)
        .filter(|path| path.is_absolute())
        .ok_or_else(|| "无法定位 Windows 系统目录".into())
}

#[cfg(target_os = "windows")]
fn reveal(file: &Path) -> Result<(), String> {
    use std::{ffi::c_void, os::windows::ffi::OsStrExt, ptr};

    #[link(name = "ole32")]
    extern "system" {
        fn CoInitializeEx(reserved: *mut c_void, flags: u32) -> i32;
        fn CoUninitialize();
        fn CoTaskMemFree(memory: *mut c_void);
    }

    #[link(name = "shell32")]
    extern "system" {
        fn SHParseDisplayName(
            name: *const u16,
            context: *mut c_void,
            item: *mut *mut c_void,
            flags: u32,
            attributes: *mut u32,
        ) -> i32;
        fn SHOpenFolderAndSelectItems(
            item: *const c_void,
            count: u32,
            children: *const *const c_void,
            flags: u32,
        ) -> i32;
    }

    let name: Vec<_> = file.as_os_str().encode_wide().chain([0]).collect();
    let mut item = ptr::null_mut();
    // A single absolute item ID opens its parent and selects the item.
    let status = unsafe {
        let init = CoInitializeEx(ptr::null_mut(), 2); // COINIT_APARTMENTTHREADED
        if init < 0 {
            return Err(format!("无法初始化文件资源管理器（0x{init:08X}）"));
        }
        let parsed = SHParseDisplayName(
            name.as_ptr(),
            ptr::null_mut(),
            &mut item,
            0,
            ptr::null_mut(),
        );
        let status = if parsed < 0 {
            parsed
        } else if item.is_null() {
            0x80004005_u32 as i32 // E_FAIL
        } else {
            SHOpenFolderAndSelectItems(item, 0, ptr::null(), 0)
        };
        CoTaskMemFree(item);
        CoUninitialize();
        status
    };
    if status < 0 {
        return Err(format!("无法在文件资源管理器中定位文件（0x{status:08X}）"));
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn terminal(directory: &Path) -> Result<(), String> {
    let terminal = std::env::var_os("LOCALAPPDATA")
        .map(std::path::PathBuf::from)
        .filter(|path| path.is_absolute())
        .map(|local| local.join("Microsoft/WindowsApps/wt.exe"))
        .filter(|path| path.exists())
        // wt uses semicolons as subcommand delimiters, even in path arguments.
        .filter(|_| !directory.to_string_lossy().contains(';'));
    if let Some(executable) = terminal {
        if launch(quiet_command(&executable).arg("-d").arg(directory)).is_ok() {
            return Ok(());
        }
    }
    if matches!(directory.components().next(), Some(std::path::Component::Prefix(prefix)) if matches!(prefix.kind(), std::path::Prefix::UNC(..)))
    {
        return Err("网络目录需要 Windows Terminal".into());
    }
    open_command_prompt(directory)
}

#[cfg(target_os = "windows")]
fn open_command_prompt(directory: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            window: *mut std::ffi::c_void,
            operation: *const u16,
            file: *const u16,
            parameters: *const u16,
            directory: *const u16,
            show: i32,
        ) -> isize;
    }

    let command = system_root()?.join("System32/cmd.exe");
    let executable: Vec<u16> = command.as_os_str().encode_wide().chain([0]).collect();
    let working_dir: Vec<u16> = directory.as_os_str().encode_wide().chain([0]).collect();
    let operation = [b'o' as u16, b'p' as u16, b'e' as u16, b'n' as u16, 0];
    let flags = [b'/' as u16, b'D' as u16, 0];
    // Use the desktop shell so the new console doesn't inherit the sidecar's
    // stdio pipes. The document's folder is passed as the working directory.
    let status = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            operation.as_ptr(),
            executable.as_ptr(),
            flags.as_ptr(),
            working_dir.as_ptr(),
            1, // SW_SHOWNORMAL
        )
    };
    if status <= 32 {
        return Err(format!("无法打开命令提示符（系统错误 {status}）"));
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn reveal(file: &Path) -> Result<(), String> {
    let directory = file.parent().ok_or("无法定位文件所在目录")?;
    launch(quiet_command(Path::new("/usr/bin/xdg-open")).arg(directory))
}

#[cfg(target_os = "linux")]
fn terminal(directory: &Path) -> Result<(), String> {
    for executable in [
        "/usr/bin/x-terminal-emulator",
        "/usr/bin/gnome-terminal",
        "/usr/bin/konsole",
        "/usr/bin/xterm",
    ] {
        let path = Path::new(executable);
        if path.is_file() && launch(quiet_command(path).current_dir(directory)).is_ok() {
            return Ok(());
        }
    }
    Err("未找到可用的系统终端".into())
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn reveal(_file: &Path) -> Result<(), String> {
    Err("此平台暂不支持打开文件管理器".into())
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn terminal(_directory: &Path) -> Result<(), String> {
    Err("此平台暂不支持打开终端".into())
}
