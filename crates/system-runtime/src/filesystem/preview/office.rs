use serde_json::{json, Value};
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::protocol::{emit, error_response};
use crate::sandbox::{self, SandboxAccess, SandboxRequest};

const MAX_INPUT: u64 = 64 * 1024 * 1024;
const TIMEOUT_MS: u64 = 18_000;
const LOCKED_PROFILE: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
    <prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop>
    <prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>
    <prop oor:name="DisableActiveContent" oor:op="fuse"><value>true</value></prop>
  </item>
  <item oor:path="/org.openoffice.Office.Writer/Content/Update">
    <prop oor:name="Link" oor:op="fuse"><value>0</value></prop>
  </item>
</oor:items>"#;

#[derive(Default)]
struct ConverterState {
    running: bool,
    stopping: bool,
    pid: Option<u32>,
}

static CONVERTER: Mutex<ConverterState> = Mutex::new(ConverterState {
    running: false,
    stopping: false,
    pid: None,
});

pub(crate) fn submit(request: Value, handler: fn(&Value) -> (Value, bool)) {
    let mut state = CONVERTER.lock().expect("converter state");
    if state.running || state.stopping {
        emit(error_response(
            request["id"].clone(),
            -32000,
            "正在生成另一份版式预览，请稍后重试",
            Some(json!({ "code": "busy" })),
        ));
        return;
    }
    state.running = true;
    std::thread::spawn(move || {
        let (response, _) = handler(&request);
        let mut state = CONVERTER.lock().expect("converter state");
        state.running = false;
        state.pid = None;
        if !state.stopping {
            emit(response);
        }
    });
}

pub(crate) fn shutdown() {
    {
        let mut state = CONVERTER.lock().expect("converter state");
        state.stopping = true;
        if let Some(pid) = state.pid {
            crate::shell::kill_tree(pid);
        }
    }
    let deadline = Instant::now() + Duration::from_millis(500);
    while CONVERTER.lock().expect("converter state").running && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(10));
    }
}

pub(crate) struct TemporaryDirectory(PathBuf);

impl Drop for TemporaryDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub(crate) fn convert(
    file: File,
    extension: &str,
    id: &str,
) -> Result<(File, TemporaryDirectory), String> {
    if !matches!(extension, "doc" | "docx" | "ppt" | "pptx" | "odt" | "odp") {
        return Err("此文件类型不支持版式预览".into());
    }
    let executable = find_libreoffice().ok_or("版式预览需要在本机安装 LibreOffice")?;
    if file.metadata().map_err(io_message)?.len() > MAX_INPUT {
        return Err("文件超过 64 MB，无法生成 Office 版式预览".into());
    }

    let directory = std::env::temp_dir().join(format!("reflexion-office-preview-{id}"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        fs::DirBuilder::new()
            .mode(0o700)
            .create(&directory)
            .map_err(io_message)?;
    }
    #[cfg(not(unix))]
    fs::create_dir(&directory).map_err(io_message)?;
    let temporary = TemporaryDirectory(directory);
    let dir = &temporary.0;
    #[cfg(windows)]
    sandbox::windows::acl::label_temporary_root(dir)?;

    let input = format!("document.{extension}");
    let mut staged = File::create(dir.join(&input)).map_err(io_message)?;
    if io::copy(&mut file.take(MAX_INPUT + 1), &mut staged).map_err(io_message)? > MAX_INPUT {
        return Err("文件超过 64 MB，无法生成 Office 版式预览".into());
    }
    drop(staged);
    let profile = dir.join("profile");
    fs::create_dir_all(profile.join("user")).map_err(io_message)?;
    fs::write(
        profile.join("user").join("registrymodifications.xcu"),
        LOCKED_PROFILE,
    )
    .map_err(io_message)?;

    // Some platform launchers require the shared shell temp mount to exist.
    fs::create_dir_all(sandbox::sandbox_temp_dir()).map_err(io_message)?;
    let args = vec![
        executable
            .to_str()
            .ok_or("LibreOffice 安装路径无效")?
            .into(),
        format!("-env:UserInstallation={}", file_url(&profile)?),
        "--headless".into(),
        "--norestore".into(),
        "--convert-to".into(),
        "pdf".into(),
        "--outdir".into(),
        ".".into(),
        input.clone(),
    ];
    let request = SandboxRequest {
        command: String::new(),
        cwd: dir.clone(),
        timeout_ms: TIMEOUT_MS,
        allow_network: false,
        access: SandboxAccess::ReadOnly,
        writable_roots: vec![dir.clone()],
    };
    let outcome = sandbox::execute_application(&request, &args, &|pid| {
        let mut state = CONVERTER.lock().expect("converter state");
        state.pid = Some(pid);
        if state.stopping {
            crate::shell::kill_tree(pid);
        }
    });
    CONVERTER.lock().expect("converter state").pid = None;
    let outcome = outcome?;
    if outcome.timed_out {
        return Err("生成版式预览超时".into());
    }
    if outcome.exit_code != Some(0) {
        return Err("LibreOffice 无法转换此文件".into());
    }
    fs::remove_file(dir.join(input)).map_err(io_message)?;
    fs::remove_dir_all(profile).map_err(io_message)?;
    let output_path = dir.join("document.pdf");
    if !fs::symlink_metadata(&output_path).is_ok_and(|entry| entry.is_file()) {
        return Err("LibreOffice 未生成 PDF，文件可能已加密或损坏".into());
    }
    let mut output = File::open(output_path).map_err(io_message)?;
    let mut signature = [0; 5];
    if output.read_exact(&mut signature).is_err() || &signature != b"%PDF-" {
        return Err("LibreOffice 生成的预览不是有效 PDF".into());
    }
    Ok((output, temporary))
}

fn io_message(error: io::Error) -> String {
    format!("无法准备 Office 版式预览：{error}")
}

fn find_libreoffice() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        let suffix = Path::new("LibreOffice.app/Contents/MacOS/soffice");
        return [
            Some(PathBuf::from("/Applications")),
            std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Applications")),
        ]
        .into_iter()
        .flatten()
        .map(|root| root.join(suffix))
        .find(|path| path.is_file());
    }
    #[cfg(windows)]
    {
        return ["ProgramW6432", "ProgramFiles", "ProgramFiles(x86)"]
            .into_iter()
            .filter_map(std::env::var_os)
            .map(|root| {
                PathBuf::from(root)
                    .join("LibreOffice")
                    .join("program")
                    .join("soffice.com")
            })
            .find(|path| path.is_file());
    }
    #[cfg(target_os = "linux")]
    {
        return [
            "/usr/bin/soffice",
            "/usr/bin/libreoffice",
            "/usr/local/bin/soffice",
        ]
        .into_iter()
        .map(PathBuf::from)
        .find(|path| path.is_file());
    }
    #[allow(unreachable_code)]
    None
}

fn file_url(path: &Path) -> Result<String, String> {
    let path = path.to_str().ok_or("Office 临时路径无效")?;
    #[cfg(windows)]
    let path = path.replace('\\', "/");
    let mut url = if path.starts_with('/') {
        "file://"
    } else {
        "file:///"
    }
    .to_string();
    for byte in path.bytes() {
        if byte.is_ascii_alphanumeric() || b"/:-._~".contains(&byte) {
            url.push(char::from(byte));
        } else {
            use std::fmt::Write;
            let _ = write!(url, "%{byte:02X}");
        }
    }
    Ok(url)
}
