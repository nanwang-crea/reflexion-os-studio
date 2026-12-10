//! Rust System Runtime：文件/Shell 系统工具的执行边界（deny-by-default）。
//! 协议：JSON-RPC 2.0 over newline-delimited stdio；stdout 只传协议，stderr 只写日志。
//! 边界职责：workspace-relative 路径规范化、`..`/绝对路径/符号链接逃逸拒绝、
//! 体量与超时上限、进程树回收、写/执行类操作的 grant 存在性检查。
//!
//! 职责拆分：`protocol`（IO/回包/错误类型）、`grant`（审批凭据校验）、
//! `filesystem`（文件/搜索实现）、`handlers`（系统命令适配）与 `handlers_git`（git 全部方法）
//! 分别独立成模块，本文件只留协议分发与主循环。

// 禁止打出仍依赖 VCRUNTIME140.dll 的 MSVC 发布二进制，环境变量覆盖
// Cargo rustflags 或从仓库外构建时也必须显式保留 +crt-static。
#[cfg(all(
    windows,
    target_env = "msvc",
    not(debug_assertions),
    not(target_feature = "crt-static")
))]
compile_error!("Windows release sidecar requires static CRT; build from repo root with .cargo/config.toml or pass -C target-feature=+crt-static");

mod computer;
mod filesystem;
mod git;
mod grant;
mod handlers;
mod handlers_git;
mod params;
mod protocol;
mod sandbox;
mod sensitive;
mod shell;
mod terminal;
mod watcher;

use serde_json::{json, Value};
use std::io::{self, BufRead};

use crate::protocol::{error_response, finish, ok_response, OpError};

fn handle_request_sync(request: &Value) -> (Value, bool) {
    let id = request.get("id").cloned().unwrap_or(Value::Null);
    let error_id = id.clone();
    let method = request.get("method").and_then(Value::as_str);
    let params = request.get("params").cloned().unwrap_or(Value::Null);

    let outcome: Result<(Value, bool), OpError> = match method {
        Some("system.ping") => Ok((ok_response(id, json!({ "ok": true })), false)),
        Some("system.shutdown") => Ok((ok_response(id, json!({ "ok": true })), true)),
        Some("chat.archive") => finish(id, filesystem::chat_archives::handle(params)),
        Some("plan.document") => finish(id, filesystem::plan_documents::handle(params)),
        Some("file.read") => finish(id, handlers::handle_file_read(params)),
        Some("workspace.external_editors") => finish(id, filesystem::external_apps::list()),
        Some("workspace.file_location") => finish(id, filesystem::external_apps::location(params)),
        Some("workspace.open_in_editor") => finish(id, filesystem::external_apps::open(params)),
        Some("file.preview.open") => finish(id, filesystem::preview::open(params)),
        Some("file.preview.read") => finish(id, filesystem::preview::read(params)),
        Some("file.preview.release") => finish(id, filesystem::preview::release(params)),
        Some("file.read_binary") => finish(id, handlers::handle_file_read_binary(params)),
        Some("file.list") => finish(id, handlers::handle_file_list(params)),
        Some("file.glob") => finish(id, handlers::handle_file_glob(params)),
        Some("file.grep") => finish(id, handlers::handle_file_grep(params)),
        Some("file.write") => finish(id, handlers::handle_file_write(params)),
        Some("file.write_stream") => finish(id, handlers::handle_file_write_stream(params)),
        Some("file.edit") => finish(id, handlers::handle_file_edit(params)),
        Some("workspace.file_mutate") => finish(id, filesystem::ui_mutations::handle(params)),
        Some("file.delete") => finish(id, handlers::handle_file_delete(params)),
        Some("file.move") => finish(id, handlers::handle_file_move(params)),
        Some("file.mkdir") => finish(id, handlers::handle_file_mkdir(params)),
        Some("file.watch") => finish(id, handlers::handle_file_watch(params)),
        Some("file.unwatch") => finish(id, handlers::handle_file_unwatch(params)),
        Some("shell.prepare_escalation") => finish(id, sandbox::escalation::prepare(params)),
        Some("shell.execute") => handlers::handle_shell_execute(id, params),
        Some("git.status") => handlers_git::handle_git_status(id, params),
        Some("git.diff") => handlers_git::handle_git_diff(id, params),
        Some("git.branches") => handlers_git::handle_git_branches(id, params),
        Some("git.log") => handlers_git::handle_git_log(id, params),
        Some("git.commit_files") => handlers_git::handle_git_commit_files(id, params),
        Some("git.commit_diff") => handlers_git::handle_git_commit_diff(id, params),
        Some("git.stage") => handlers_git::handle_git_stage(id, params),
        Some("git.unstage") => handlers_git::handle_git_unstage(id, params),
        Some("git.commit") => handlers_git::handle_git_commit(id, params),
        Some("git.fetch") => handlers_git::handle_git_fetch(id, params),
        Some("git.push") => handlers_git::handle_git_push(id, params),
        Some("git.pull") => handlers_git::handle_git_pull(id, params),
        Some("git.branch_create") => handlers_git::handle_git_branch_create(id, params),
        Some("git.branch_switch") => handlers_git::handle_git_branch_switch(id, params),
        Some("git.remotes") => handlers_git::handle_git_remotes(id, params),
        Some("git.remote_add") => handlers_git::handle_git_remote_add(id, params),
        Some("git.remote_remove") => handlers_git::handle_git_remote_remove(id, params),
        Some("terminal.spawn") => finish(id, handlers::handle_terminal_spawn(params)),
        Some("terminal.attach") => finish(id, handlers::handle_terminal_attach(params)),
        Some("terminal.write") => finish(id, handlers::handle_terminal_write(params)),
        Some("terminal.resize") => finish(id, handlers::handle_terminal_resize(params)),
        Some("terminal.ack") => finish(id, handlers::handle_terminal_ack(params)),
        Some("terminal.close") => finish(id, handlers::handle_terminal_close(params)),
        Some(name) => Err(OpError::new(
            "method_not_found",
            format!("Method not found: {name}"),
        )),
        None => Err(OpError::new(
            "invalid_request",
            "Invalid request".to_string(),
        )),
    };

    match outcome {
        // Null 哨兵：异步回包，主循环不再写响应。
        Ok((Value::Null, stop)) => (Value::Null, stop),
        Ok((response, stop)) => (response, stop),
        Err(error) => (
            error_response(
                error_id,
                -32000,
                &error.message,
                Some(json!({ "code": error.code, "details": error.details })),
            ),
            false,
        ),
    }
}

#[cfg(test)]
mod tests {
    use crate::grant::{canonical_digest, require_grant};
    use serde_json::json;

    fn grant(workspace: &str, operation: &str, expires_at: u64) -> String {
        json!({
            "version": 2, "grantId": "grant-1", "requestId": "request-1", "sessionId": "session-1",
            "workspaceId": workspace, "operation": operation, "source": "once",
            "subjectDigest": canonical_digest(operation, &["note.txt"]),
            "sandbox": "workspace-write", "sandboxNetwork": false,
            "expiresAt": expires_at,
        })
        .to_string()
    }

    fn parts() -> Vec<String> {
        vec!["note.txt".to_string()]
    }

    #[test]
    fn validates_grant_binding_and_expiry() {
        let future = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64
            + 60_000;
        assert!(require_grant(
            &grant("/workspace", "file.write", future),
            "/workspace",
            "file.write",
            &parts(),
        )
        .is_ok());
        assert_eq!(
            require_grant(
                &grant("/other", "file.write", future),
                "/workspace",
                "file.write",
                &parts(),
            )
            .unwrap_err()
            .code,
            "invalid_grant"
        );
        assert_eq!(
            require_grant(
                &grant("/workspace", "shell.execute", future),
                "/workspace",
                "file.write",
                &parts(),
            )
            .unwrap_err()
            .code,
            "invalid_grant"
        );
        assert_eq!(
            require_grant(
                &grant("/workspace", "file.write", 0),
                "/workspace",
                "file.write",
                &parts(),
            )
            .unwrap_err()
            .code,
            "grant_expired"
        );
        // digest 与实际资源不符：即使其余绑定全部正确也拒绝（approval_subject_mismatch）。
        assert_eq!(
            require_grant(
                &grant("/workspace", "file.write", future),
                "/workspace",
                "file.write",
                &["other.txt".to_string()],
            )
            .unwrap_err()
            .code,
            "approval_subject_mismatch"
        );
    }

    #[test]
    fn rejects_malformed_and_incomplete_grants() {
        assert_eq!(
            require_grant("grant-1", "/workspace", "file.write", &parts())
                .unwrap_err()
                .code,
            "invalid_grant"
        );
        let value = json!({ "version": 2, "grantId": "g", "requestId": "r", "sessionId": "", "workspaceId": "/workspace",
            "operation": "file.write", "source": "once", "subjectDigest": "sha256:abc", "sandbox": "workspace-write",
            "sandboxNetwork": false, "expiresAt": u64::MAX });
        assert_eq!(
            require_grant(&value.to_string(), "/workspace", "file.write", &parts())
                .unwrap_err()
                .code,
            "invalid_grant"
        );
        // 旧 V1 形状（scope 字段、无 version/digest）必须整体失效。
        let legacy = json!({ "grantId": "g", "requestId": "r", "sessionId": "s", "workspaceId": "/workspace",
            "operation": "file.write", "scope": "once", "expiresAt": u64::MAX });
        assert_eq!(
            require_grant(&legacy.to_string(), "/workspace", "file.write", &parts())
                .unwrap_err()
                .code,
            "invalid_grant"
        );
    }
}

fn main() {
    protocol::emit(protocol::ready_message());
    let stdin = io::stdin();

    for line in stdin.lock().lines() {
        let line = match line {
            Ok(value) => value,
            Err(_) => break,
        };
        let request: Value = match serde_json::from_str(&line) {
            Ok(value) => value,
            Err(_) => {
                protocol::emit(error_response(Value::Null, -32700, "Parse error", None));
                continue;
            }
        };
        // 无 id 的通知不产生回包：目前只有 system.cancel（中止运行中的 shell）。
        if request.get("id").is_none() {
            if request.get("method").and_then(Value::as_str) == Some("system.cancel") {
                handlers::handle_cancel(request.get("params").unwrap_or(&Value::Null));
                computer::dispatch::cancel(&request["params"]["requestId"]);
            }
            continue;
        }
        if request["method"]
            .as_str()
            .is_some_and(|m| m.starts_with("computer."))
        {
            computer::dispatch::submit(request);
            continue;
        }
        if request["method"] == "file.preview.open" && request["params"]["layout"] == true {
            filesystem::preview::submit_layout(request, handle_request_sync);
            continue;
        }
        if request
            .get("method")
            .and_then(Value::as_str)
            .is_some_and(|method| method.starts_with("file.") || method == "workspace.file_mutate")
        {
            filesystem::dispatch::submit(request, handle_request_sync);
            continue;
        }
        let (response, should_stop) = handle_request_sync(&request);
        // Null 哨兵：shell.execute 异步回包，这里不写。
        if !response.is_null() {
            protocol::emit(response);
        }
        if should_stop {
            break;
        }
    }

    // 关停统一回收（shutdown 与 stdin EOF 两条路径都收敛到这里）：
    // 所有活跃终端会话并行 close，不留孤儿 PTY 子进程。
    filesystem::preview::shutdown();
    computer::dispatch::shutdown();
    let reaped = terminal::service::close_all();
    watcher::stop_all();
    eprintln!("terminal sessions reaped: {reaped}");

    eprintln!("system runtime stopped");
}
