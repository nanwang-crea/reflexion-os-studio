use std::{
    path::Path,
    process::{Command, Stdio},
};

use super::Editor;

#[cfg(target_os = "macos")]
mod macos;

#[cfg(target_os = "macos")]
pub(super) use macos::{installed, open};

#[cfg(not(target_os = "macos"))]
pub(super) fn installed(editor: Editor) -> bool {
    executable(editor).is_some()
}

#[cfg(not(target_os = "macos"))]
pub(super) fn open(editor: Editor, file: &Path) -> Result<(), String> {
    let executable = executable(editor).ok_or("未找到该应用，请检查是否已安装")?;
    #[cfg(target_os = "windows")]
    let file = &windows_app_path(file);
    let mut child = quiet_command(&executable)
        .arg(file)
        .spawn()
        .map_err(|error| format!("无法启动应用：{error}"))?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

pub(super) fn quiet_command(executable: &Path) -> Command {
    let mut command = Command::new(executable);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    command
}

#[cfg(target_os = "windows")]
fn executable(editor: Editor) -> Option<std::path::PathBuf> {
    use std::{env, path::PathBuf};

    let program_files = ["ProgramFiles", "ProgramFiles(x86)"]
        .into_iter()
        .filter_map(env::var_os)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute());
    let local = env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute());
    let mut candidates = Vec::new();
    for root in program_files {
        match editor {
            Editor::Word => {
                candidates.push(root.join("Microsoft Office/root/Office16/WINWORD.EXE"));
                candidates.push(root.join("Microsoft Office/Office16/WINWORD.EXE"));
            }
            Editor::Vscode => candidates.push(root.join("Microsoft VS Code/Code.exe")),
            Editor::Cursor => candidates.push(root.join("Cursor/Cursor.exe")),
            Editor::Idea => candidates.extend(idea_executables(&root.join("JetBrains"))),
        }
    }
    if let Some(local) = local {
        match editor {
            Editor::Vscode => candidates.push(local.join("Programs/Microsoft VS Code/Code.exe")),
            Editor::Cursor => candidates.push(local.join("Programs/Cursor/Cursor.exe")),
            Editor::Idea => candidates.extend(idea_executables(&local.join("Programs"))),
            Editor::Word => {}
        }
    }
    candidates.into_iter().find(|path| path.is_file())
}

#[cfg(target_os = "windows")]
fn idea_executables(directory: &Path) -> impl Iterator<Item = std::path::PathBuf> {
    std::fs::read_dir(directory)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter_map(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .starts_with("IntelliJ IDEA")
                .then(|| entry.path().join("bin/idea64.exe"))
        })
}

// Desktop editors may reject the verbatim spelling returned by canonicalize.
#[cfg(target_os = "windows")]
pub(super) fn windows_app_path(path: &Path) -> std::path::PathBuf {
    if let Some(value) = path.to_str() {
        if let Some(unc) = value.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{unc}").into();
        }
        if let Some(drive) = value.strip_prefix(r"\\?\") {
            let bytes = drive.as_bytes();
            if bytes.len() >= 3
                && bytes[0].is_ascii_alphabetic()
                && bytes[1] == b':'
                && bytes[2] == b'\\'
            {
                return drive.into();
            }
        }
    }
    path.to_owned()
}

#[cfg(target_os = "linux")]
fn executable(editor: Editor) -> Option<std::path::PathBuf> {
    let names: &[&str] = match editor {
        Editor::Word => &[],
        Editor::Cursor => &["cursor"],
        Editor::Idea => &[
            "idea",
            "intellij-idea",
            "intellij-idea-ultimate",
            "intellij-idea-community",
        ],
        Editor::Vscode => &["code"],
    };
    ["/usr/bin", "/usr/local/bin", "/snap/bin"]
        .into_iter()
        .flat_map(|directory| {
            names
                .iter()
                .map(move |name| Path::new(directory).join(name))
        })
        .find(|path| path.is_file())
}

#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
fn executable(_editor: Editor) -> Option<std::path::PathBuf> {
    None
}
