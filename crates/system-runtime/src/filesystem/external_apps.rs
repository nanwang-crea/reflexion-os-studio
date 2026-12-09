use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::paths::resolve_in_workspace;
use crate::protocol::{workspace_root, OpError};

#[path = "external_apps/platform.rs"]
mod platform;

#[path = "external_apps/file_location.rs"]
mod file_location;

pub(crate) use file_location::location;

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Editor {
    Word,
    Cursor,
    Idea,
    Vscode,
}

const EDITORS: [Editor; 4] = [Editor::Word, Editor::Cursor, Editor::Idea, Editor::Vscode];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OpenRequest {
    workspace_root: String,
    path: String,
    editor: Editor,
}

pub(crate) fn list() -> Result<Value, OpError> {
    let editors: Vec<_> = EDITORS
        .into_iter()
        .filter(|editor| platform::installed(*editor))
        .collect();
    Ok(json!({ "editors": editors }))
}

fn existing_file(root: &Path, relative: &str) -> Result<std::path::PathBuf, String> {
    let file = resolve_in_workspace(root, relative)?;
    if !file.is_file() {
        return Err("文件已不存在或不是普通文件".into());
    }
    Ok(file)
}

fn validate_file(
    root: &Path,
    relative: &str,
    editor: Editor,
) -> Result<std::path::PathBuf, String> {
    let file = existing_file(root, relative)?;
    if matches!(editor, Editor::Word)
        && !file
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("doc") || ext.eq_ignore_ascii_case("docx"))
    {
        return Err("Word 入口仅用于 .doc 和 .docx 文件".into());
    }
    Ok(file)
}

pub(crate) fn open(params: Value) -> Result<Value, OpError> {
    let params: OpenRequest = serde_json::from_value(params)
        .map_err(|error| OpError::new("invalid_request", error.to_string()))?;
    let root = workspace_root(&params.workspace_root)?;
    let file = validate_file(&root, &params.path, params.editor)
        .map_err(|error| OpError::new("invalid_request", error))?;
    platform::open(params.editor, &file).map_err(|error| OpError::new("app_open_failed", error))?;
    Ok(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_file_and_word_format() {
        let root =
            std::env::temp_dir().join(format!("reflexion-open-editor-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("带空格 原稿.DOCX"), []).unwrap();
        std::fs::write(root.join("source.ts"), []).unwrap();
        assert!(validate_file(&root, "带空格 原稿.DOCX", Editor::Word).is_ok());
        assert!(validate_file(&root, "source.ts", Editor::Word).is_err());
        assert!(validate_file(&root, "source.ts", Editor::Cursor).is_ok());
        assert!(validate_file(&root, "../source.ts", Editor::Cursor).is_err());
        assert!(validate_file(&root, "missing.ts", Editor::Cursor).is_err());
        assert!(validate_file(&root, ".", Editor::Cursor).is_err());

        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(std::env::temp_dir(), root.join("outside")).unwrap();
            assert!(validate_file(&root, "outside/not-ours.ts", Editor::Cursor).is_err());
        }
        std::fs::remove_dir_all(root).unwrap();
    }
}
