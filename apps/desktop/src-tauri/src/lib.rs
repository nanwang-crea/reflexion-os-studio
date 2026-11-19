//! Tauri 宿主入口：窗口 + sidecar supervisor。
//! 进程监管见 supervisor.rs、路径解析见 sidecar_paths.rs、
//! 关停与信号见 shutdown.rs；本文件只做装配与 Tauri 命令注册。

mod browser;
mod frontend_assets;
mod host;
mod logging;
mod orphan_cleanup;
mod shutdown;
mod sidecar_paths;
mod supervisor;

use std::sync::atomic::{AtomicBool, AtomicU64};
use std::sync::{Arc, Mutex};
use tauri::{Manager, State};

use supervisor::{initial_snapshot, BootstrapSnapshot, RuntimeRestartState, SupervisorState};

include!(concat!(env!("OUT_DIR"), "/runtime_methods.rs"));

#[tauri::command]
fn bootstrap_get_state(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    state: State<'_, Arc<SupervisorState>>,
) -> Result<BootstrapSnapshot, String> {
    host::caller::trusted(&webview, &app, &["main"])?;
    state
        .snapshot
        .lock()
        .map(|snapshot| snapshot.clone())
        .map_err(|_| "bootstrap state lock poisoned".to_string())
}

/// 前端访问 Runtime 的唯一通道：白名单方法校验 + supervisor 转发。
#[tauri::command]
fn runtime_request(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    state: State<'_, Arc<SupervisorState>>,
    method: String,
    params: serde_json::Value,
) -> Result<u64, String> {
    host::caller::trusted(&webview, &app, &["main"])?;
    if !RUNTIME_METHODS.contains(&method.as_str()) {
        return Err(format!("method not allowed: {method}"));
    }
    supervisor::runtime_request_impl(&state, method, params)
}

fn application_context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!()
}

/// Packaging-only probe: never initializes a window, sidecars, or user data.
pub fn verify_frontend_assets() -> Result<(), String> {
    frontend_assets::verify(&application_context())
}

pub fn run() {
    #[cfg(all(
        feature = "cef-browser",
        any(target_os = "macos", target_os = "windows")
    ))]
    if let Err(error) = browser::cef::bootstrap() {
        logging::write(&error);
    }
    shutdown::install_terminate_signal_handler();
    let state = Arc::new(SupervisorState {
        snapshot: Mutex::new(initial_snapshot()),
        runtime: Mutex::new(None),
        stopping: AtomicBool::new(false),
        request_seq: AtomicU64::new(0),
        restart: Mutex::new(RuntimeRestartState { count: 0 }),
    });
    let state_for_setup = state.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(state)
        .manage(browser::BrowserState::default())
        .invoke_handler(tauri::generate_handler![
            bootstrap_get_state,
            shutdown::close_application,
            runtime_request,
            host::external::open_external,
            browser::commands::browser_open,
            browser::commands::browser_capabilities,
            browser::commands::browser_clear_data,
            browser::downloads::browser_downloads,
            browser::downloads::browser_download_action,
            browser::commands::browser_control,
            browser::import::browser_import,
            browser::import::browser_credentials,
            browser::import::browser_fill,
            browser::import::browser_password_manage,
            browser::import::browser_clear_credentials
        ])
        .setup(move |app| {
            match app.path().app_log_dir() {
                Ok(directory) => logging::init(directory),
                Err(error) => logging::write(&format!("[host] log directory unavailable: {error}")),
            }
            logging::write(&format!(
                "[host] ReflexionOS Studio {} ({} {})",
                env!("CARGO_PKG_VERSION"),
                std::env::consts::OS,
                std::env::consts::ARCH
            ));
            #[cfg(all(
                feature = "cef-browser",
                any(target_os = "macos", target_os = "windows")
            ))]
            if let Err(error) = browser::cef::initialize(app.handle()) {
                logging::write(&format!("[host] CEF unavailable: {error}"));
            }
            #[cfg(all(
                feature = "cef-acceptance",
                any(target_os = "macos", target_os = "windows")
            ))]
            browser::cef::ownership_probe::start(app.handle());
            shutdown::install_terminate_signal_handler();
            supervisor::start_sidecars(app.handle(), state_for_setup.clone());
            Ok(())
        })
        .build(application_context())
        .expect("error while building ReflexionOS Studio")
        .run(|app_handle, event| {
            match event {
                tauri::RunEvent::ExitRequested { api, .. } => {
                    if !shutdown::exit_allowed() {
                        api.prevent_exit();
                        shutdown::request_exit(app_handle);
                    }
                }
                tauri::RunEvent::Exit => shutdown::kill_remaining_runtime(app_handle),
                tauri::RunEvent::WindowEvent {
                    label,
                    event: tauri::WindowEvent::Destroyed,
                    ..
                } if label == "main" => {
                    // 页面已确认关闭；等 Wry 的窗口资源释放后才关闭 CEF。
                    #[cfg(all(
                        feature = "cef-browser",
                        any(target_os = "macos", target_os = "windows")
                    ))]
                    browser::cef::window_destroyed(app_handle.clone());
                    browser::dispose();
                }
                _ => {}
            }
        });
}

#[cfg(all(
    feature = "cef-browser",
    any(target_os = "macos", target_os = "windows")
))]
pub fn cef_distribution() -> Result<std::path::PathBuf, String> {
    browser::cef::distribution()
}
#[cfg(all(feature = "cef-browser", target_os = "windows"))]
#[no_mangle]
pub unsafe extern "C" fn RunWinMain(
    instance: cef::sys::HINSTANCE,
    _command: *const u16,
    _show: i32,
    sandbox: *mut u8,
    _version_info: *mut std::ffi::c_void,
) -> i32 {
    if std::env::args_os().any(|arg| arg == "--verify-frontend-assets") {
        return match verify_frontend_assets() {
            Ok(()) => 0,
            Err(error) => {
                eprintln!("Embedded frontend verification failed in CEF host DLL: {error}");
                1
            }
        };
    }
    browser::cef::SANDBOX.store(sandbox as usize, std::sync::atomic::Ordering::Release);
    let _ = browser::cef::bootstrap();
    let args = cef::MainArgs { instance };
    let code = cef::execute_process(Some(&args), None::<&mut cef::App>, sandbox);
    if code >= 0 {
        return code;
    }
    run();
    0
}
