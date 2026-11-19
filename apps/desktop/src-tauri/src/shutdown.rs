//! 优雅关停与兜底收割：协议关停（runtime.shutdown）→ 超时整树收割。
//! 信号只作兜底（POSIX）；Windows 无 SIGTERM，依赖协议关停 + taskkill 树杀。

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::json;
use std::io::Write;
use tauri::Manager;

use super::supervisor::{SidecarProcess, SupervisorState};

const EXIT_TIMEOUT: Duration = Duration::from_secs(8);
static EXIT_REQUESTED: AtomicBool = AtomicBool::new(false);
static BROWSER_CLOSED: AtomicBool = AtomicBool::new(false);
static EXIT_ALLOWED: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub(super) fn close_application(
    webview: tauri::Webview,
    app: tauri::AppHandle,
) -> Result<(), String> {
    super::host::caller::trusted(&webview, &app, &["main"])?;
    // 与 Cmd+Q / 菜单退出共用同一条优雅关停路径：先关 CEF 与 runtime 树，
    // 再由关停流程结束进程。直接 app.exit(0) 会跳过 CEF shutdown 与窗口
    // 销毁，CEF helper 与 WebKit XPC 因此成为孤儿残留。
    request_exit(&app);
    Ok(())
}

pub(super) fn exit_allowed() -> bool {
    EXIT_ALLOWED.load(Ordering::Acquire)
}

pub(super) fn request_exit(app: &tauri::AppHandle) {
    if !EXIT_REQUESTED.swap(true, Ordering::AcqRel) {
        let handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(EXIT_TIMEOUT);
            kill_remaining_runtime(&handle);
            // macOS/Linux 的硬超时不能再进入可能卡住的 native 退出回调。
            #[cfg(unix)]
            unsafe {
                libc::_exit(0);
            }
            #[cfg(not(unix))]
            std::process::exit(0);
        });
        let handle = app.clone();
        std::thread::spawn(move || finish_exit(handle));
        super::logging::write("[host] shutdown requested");
    }

    #[cfg(all(
        feature = "cef-browser",
        any(target_os = "macos", target_os = "windows")
    ))]
    if super::browser::cef::ready() {
        super::browser::cef::shutdown();
        return;
    }

    super::browser::dispose();
    BROWSER_CLOSED.store(true, Ordering::Release);
}

fn finish_exit(app: tauri::AppHandle) {
    let state = app.try_state::<Arc<SupervisorState>>();
    if let Some(state) = &state {
        begin_shutdown(state.inner());
    }
    let started = Instant::now();
    while started.elapsed() < EXIT_TIMEOUT {
        let runtime_closed = state.as_ref().is_none_or(|state| {
            state
                .runtime
                .try_lock()
                .is_ok_and(|runtime| runtime.is_none())
        });
        if BROWSER_CLOSED.load(Ordering::Acquire) && runtime_closed {
            super::logging::write("[host] browser and runtime shutdown complete");
            EXIT_ALLOWED.store(true, Ordering::Release);
            app.exit(0);
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

pub(super) fn kill_remaining_runtime(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<Arc<SupervisorState>>() {
        kill_runtime_tree(state.inner());
    }
}

pub(super) fn begin_shutdown(state: &SupervisorState) {
    if state.stopping.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Ok(mut snapshot) = state.snapshot.lock() {
        snapshot.state = "stopping".to_string();
        snapshot.detail = None;
    }
    // Rust 的协议关停由 TS 负责（runtime.shutdown → system.shutdown → 退出）；
    // 宿主只等待，超时后 kill_runtime_tree 兜底收割整棵树。
    if let Ok(mut guard) = state.runtime.lock() {
        if let Some(process) = guard.as_mut() {
            let message = json!({ "jsonrpc": "2.0", "id": 1, "method": "runtime.shutdown" });
            let _ = writeln!(process.stdin, "{message}");
        }
    }
}

/// 兜底收割：TS 及其整棵子进程树（含 TS spawn 的 Rust System Runtime）。
pub(super) fn kill_runtime_tree(state: &SupervisorState) {
    let Ok(mut guard) = state.runtime.try_lock() else {
        // 协议管道卡住时，退出兜底也必须能回收属于本应用的进程组。
        let pid = super::supervisor::TERMINATED_RUNTIME_PID.load(Ordering::SeqCst);
        if pid > 0 {
            kill_runtime_descendants(pid as u32);
        }
        return;
    };
    let Some(process) = guard.as_mut() else {
        return;
    };
    kill_process_tree(process);
}

fn kill_process_tree(process: &mut SidecarProcess) {
    kill_runtime_descendants(process.child.id());
    let _ = process.child.kill();
}

fn kill_runtime_descendants(pid: u32) {
    #[cfg(unix)]
    {
        // TS 在独立进程组（pgid == 其 pid），负号 PGID 信号覆盖整棵组。
        unsafe {
            libc::kill(-(pid as i32), libc::SIGKILL);
        }
    }
    #[cfg(windows)]
    {
        // taskkill /T 按父子关系终止整棵树，/F 强制。
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(0x08000000)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

#[cfg(unix)]
extern "C" fn on_terminate_signal(_signal: libc::c_int) {
    // async-signal-safe：只做 kill(-pgid) 与 _exit，不触碰锁/堆。
    // 宿主被 TERM/INT 时 Tauri 不经过窗口关闭路径，必须在此收割 TS 进程组，
    // 否则 TS 及其 Rust 子进程全部孤儿化。优雅关停仍走 runtime.shutdown 协议。
    let pid = super::supervisor::TERMINATED_RUNTIME_PID.load(Ordering::SeqCst);
    if pid > 0 {
        kill_runtime_descendants(pid as u32);
    }
    unsafe {
        libc::_exit(0);
    }
}

pub(super) fn install_terminate_signal_handler() {
    #[cfg(unix)]
    unsafe {
        libc::signal(
            libc::SIGTERM,
            on_terminate_signal as *const () as libc::sighandler_t,
        );
        libc::signal(
            libc::SIGINT,
            on_terminate_signal as *const () as libc::sighandler_t,
        );
        // 终端关闭/挂断等场景同样会孤儿化 sidecar，与 TERM/INT 同路收割。
        libc::signal(
            libc::SIGHUP,
            on_terminate_signal as *const () as libc::sighandler_t,
        );
        libc::signal(
            libc::SIGQUIT,
            on_terminate_signal as *const () as libc::sighandler_t,
        );
    }
}
