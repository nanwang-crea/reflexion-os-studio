//! Desktop preview leases. The renderer never receives a native filesystem path.
mod office;

use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};

use super::paths::resolve_in_workspace;
use crate::protocol::{workspace_root, OpError};

const LEASE_IDLE: Duration = Duration::from_secs(65 * 60);
const MAX_LEASES: usize = 128;
const MAX_RANGE: usize = 512 * 1024;

struct Lease {
    file: File,
    size: u64,
    modified: Option<SystemTime>,
    _temporary: Option<office::TemporaryDirectory>,
}
type Leases = HashMap<String, (Arc<Mutex<Lease>>, Instant)>;

fn leases() -> &'static Mutex<Leases> {
    static LEASES: OnceLock<Mutex<Leases>> = OnceLock::new();
    LEASES.get_or_init(|| Mutex::new(HashMap::new()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenParams {
    workspace_root: String,
    path: String,
    id: String,
    layout: bool,
}

pub(crate) fn open(params: Value) -> Result<Value, OpError> {
    let params: OpenParams = serde_json::from_value(params).map_err(preview_error)?;
    if params.id.len() != 48 || !params.id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(preview_error("Invalid preview id"));
    }
    let root = workspace_root(&params.workspace_root)?;
    let path = resolve_in_workspace(&root, &params.path).map_err(preview_error)?;
    let extension = Path::new(&params.path)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let file = open_checked_file(&root, &params.path, &path)?;
    let (file, temporary, mime) = if params.layout {
        let (file, temporary) =
            office::convert(file, &extension, &params.id).map_err(preview_error)?;
        (file, Some(temporary), "application/pdf")
    } else {
        let mime = match extension.as_str() {
            "pdf" => "application/pdf",
            "mp4" => "video/mp4",
            "mov" => "video/quicktime",
            "webm" => "video/webm",
            _ => return Err(preview_error("此文件类型不支持按范围预览")),
        };
        (file, None, mime)
    };
    let metadata = file.metadata().map_err(preview_error)?;
    let size = metadata.len();
    let mut leases = leases().lock().map_err(preview_error)?;
    leases.retain(|_, (_, used)| used.elapsed() < LEASE_IDLE);
    if leases.len() >= MAX_LEASES || leases.contains_key(&params.id) {
        return Err(preview_error("活动文件预览过多"));
    }
    leases.insert(
        params.id,
        (
            Arc::new(Mutex::new(Lease {
                file,
                size,
                modified: metadata.modified().ok(),
                _temporary: temporary,
            })),
            Instant::now(),
        ),
    );
    Ok(json!({ "sizeBytes": size, "mimeType": mime }))
}

fn open_checked_file(root: &Path, relative: &str, path: &Path) -> Result<File, OpError> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW);
    }
    if !path.is_file() {
        return Err(preview_error("文件不存在或不是普通文件"));
    }
    let file = options.open(path).map_err(preview_error)?;
    let opened = file.metadata().map_err(preview_error)?;
    let current = resolve_in_workspace(root, relative).map_err(preview_error)?;
    let metadata = current.metadata().map_err(preview_error)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if opened.dev() != metadata.dev() || opened.ino() != metadata.ino() {
            return Err(preview_error("预览文件已更改，请重新打开"));
        }
    }
    if current != path || !opened.is_file() || !metadata.is_file() {
        return Err(preview_error("预览文件已更改，请重新打开"));
    }
    #[cfg(windows)]
    if windows_path_of(&file).as_deref() != Some(path) {
        return Err(preview_error("预览文件已更改，请重新打开"));
    }
    Ok(file)
}

#[cfg(windows)]
fn windows_path_of(file: &File) -> Option<std::path::PathBuf> {
    use std::os::windows::{ffi::OsStringExt, io::AsRawHandle};
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Storage::FileSystem::{GetFinalPathNameByHandleW, VOLUME_NAME_DOS};

    let handle = HANDLE(file.as_raw_handle());
    let required = unsafe { GetFinalPathNameByHandleW(handle, &mut [], VOLUME_NAME_DOS) };
    let mut path = vec![0; required as usize];
    let len = unsafe { GetFinalPathNameByHandleW(handle, &mut path, VOLUME_NAME_DOS) } as usize;
    (len > 0 && len < path.len()).then(|| std::ffi::OsString::from_wide(&path[..len]).into())
}

#[derive(Deserialize)]
struct ReadParams {
    id: String,
    offset: u64,
    length: usize,
}

pub(crate) fn read(params: Value) -> Result<Value, OpError> {
    let params: ReadParams = serde_json::from_value(params).map_err(preview_error)?;
    let lease = {
        let mut leases = leases().lock().map_err(preview_error)?;
        let (lease, used) = leases
            .get_mut(&params.id)
            .filter(|(_, used)| used.elapsed() < LEASE_IDLE)
            .ok_or_else(|| preview_error("文件预览已失效"))?;
        *used = Instant::now();
        Arc::clone(lease)
    };
    let mut lease = lease.lock().map_err(preview_error)?;
    if params.length == 0
        || params.length > MAX_RANGE
        || params.offset.saturating_add(params.length as u64) > lease.size
    {
        return Err(preview_error("Invalid preview range"));
    }
    super::dispatch::check_cancelled().map_err(preview_error)?;
    let metadata = lease.file.metadata().map_err(preview_error)?;
    if metadata.len() != lease.size || metadata.modified().ok() != lease.modified {
        return Err(preview_error("预览文件已更改，请重新打开"));
    }
    let mut bytes = vec![0; params.length];
    lease
        .file
        .seek(SeekFrom::Start(params.offset))
        .map_err(preview_error)?;
    lease.file.read_exact(&mut bytes).map_err(preview_error)?;
    Ok(json!({ "dataBase64": base64::engine::general_purpose::STANDARD.encode(bytes) }))
}

pub(crate) fn release(params: Value) -> Result<Value, OpError> {
    if let Some(id) = params["id"].as_str() {
        leases().lock().map_err(preview_error)?.remove(id);
    }
    Ok(json!({ "released": true }))
}

pub(crate) fn submit_layout(request: Value, handler: fn(&Value) -> (Value, bool)) {
    office::submit(request, handler);
}

pub(crate) fn shutdown() {
    office::shutdown();
    if let Ok(mut leases) = leases().lock() {
        leases.clear();
    }
}

fn preview_error(message: impl std::fmt::Display) -> OpError {
    OpError::new("preview_error", message.to_string())
}
