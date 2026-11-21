//! 文件树用户动作。独立于 Agent 工具，不向模型暴露免审批入口。
use super::{mutate, paths::resolve_in_workspace};
use crate::protocol::{workspace_root, OpError};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{fs, path::Path};

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
enum Action {
    Create { path: String },
    Mkdir { path: String },
    Delete { path: String },
    Move { path: String, to: String },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Params {
    workspace_root: String,
    #[serde(flatten)]
    action: Action,
}

fn target(root: &Path, path: &str) -> Result<std::path::PathBuf, String> {
    let target = resolve_in_workspace(root, path)?;
    if target == root.canonicalize().map_err(|e| e.to_string())? {
        return Err("不能修改工作区根目录".into());
    }
    Ok(target)
}

fn execute(root: &Path, action: Action) -> Result<(), String> {
    match action {
        Action::Create { path } => {
            let target = target(root, &path)?;
            // create_new 原子拒绝同名目标，永不覆盖已有文件。
            fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(target)
                .map_err(|e| e.to_string())?;
        }
        Action::Mkdir { path } => {
            let target = target(root, &path)?;
            fs::create_dir(target).map_err(|e| e.to_string())?;
        }
        Action::Delete { path } => {
            target(root, &path)?;
            mutate::delete(root, &path)?;
        }
        Action::Move { path, to } => {
            target(root, &path)?;
            target(root, &to)?;
            mutate::move_path(root, &path, &to)?;
        }
    }
    Ok(())
}

pub fn handle(params: Value) -> Result<Value, OpError> {
    let params: Params = serde_json::from_value(params)
        .map_err(|e| OpError::new("invalid_request", e.to_string()))?;
    let root = workspace_root(&params.workspace_root)?;
    execute(&root, params.action).map_err(|e| OpError::new("file_error", e))?;
    Ok(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn user_actions_preserve_boundaries_and_existing_files() {
        let root = std::env::temp_dir().join(format!("reflexion-ui-files-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        execute(
            &root,
            Action::Create {
                path: "note.md".into(),
            },
        )
        .unwrap();
        fs::write(root.join("note.md"), "keep").unwrap();
        assert!(execute(
            &root,
            Action::Create {
                path: "note.md".into()
            }
        )
        .is_err());
        assert_eq!(fs::read_to_string(root.join("note.md")).unwrap(), "keep");
        assert!(execute(&root, Action::Delete { path: ".".into() }).is_err());
        assert!(execute(
            &root,
            Action::Move {
                path: ".".into(),
                to: "other".into()
            }
        )
        .is_err());
        assert!(execute(
            &root,
            Action::Create {
                path: "../escape".into()
            }
        )
        .is_err());
        execute(
            &root,
            Action::Mkdir {
                path: "folder".into(),
            },
        )
        .unwrap();
        execute(
            &root,
            Action::Move {
                path: "note.md".into(),
                to: "folder/renamed.md".into(),
            },
        )
        .unwrap();
        execute(
            &root,
            Action::Delete {
                path: "folder".into(),
            },
        )
        .unwrap();
        assert!(!root.join("folder").exists());
        fs::remove_dir_all(root).unwrap();
    }
}
