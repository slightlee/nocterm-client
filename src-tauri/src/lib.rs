use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use tauri::{AppHandle, Emitter, State};

#[derive(Serialize)]
struct AppInfo {
    name: String,
    version: String,
    os: String,
    arch: String,
}

#[derive(Serialize)]
struct SystemInfo {
    hostname: String,
    username: String,
    home_dir: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalTerminalOpenResponse {
    terminal_id: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LocalTerminalOutput {
    terminal_id: String,
    data: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LocalTerminalExit {
    terminal_id: String,
    code: Option<i32>,
}

struct LocalTerminal {
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
    master: Box<dyn MasterPty + Send>,
}

#[derive(Default)]
struct LocalTerminalState {
    inner: Arc<LocalTerminalInner>,
}

#[derive(Default)]
struct LocalTerminalInner {
    terminals: Mutex<HashMap<String, LocalTerminal>>,
    next_id: AtomicU64,
}

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[tauri::command]
fn get_app_info() -> AppInfo {
    AppInfo {
        name: env!("CARGO_PKG_NAME").to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
    }
}

#[tauri::command]
fn get_system_info() -> SystemInfo {
    SystemInfo {
        hostname: hostname::get()
            .map(|h| h.to_string_lossy().to_string())
            .unwrap_or_default(),
        username: whoami::username(),
        home_dir: dirs::home_dir()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default(),
    }
}

fn default_shell() -> String {
    #[cfg(windows)]
    {
        std::env::var("COMSPEC").unwrap_or_else(|_| "powershell.exe".to_string())
    }

    #[cfg(not(windows))]
    {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string())
    }
}

#[tauri::command]
fn open_local_terminal(
    app: AppHandle,
    state: State<LocalTerminalState>,
    cols: u16,
    rows: u16,
) -> Result<LocalTerminalOpenResponse, String> {
    let cols = cols.max(1);
    let rows = rows.max(1);
    let terminal_id = format!(
        "local-{}",
        state.inner.next_id.fetch_add(1, Ordering::Relaxed) + 1
    );

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|err| format!("创建本地 PTY 失败: {err}"))?;

    let mut cmd = CommandBuilder::new(default_shell());
    if let Some(home_dir) = dirs::home_dir() {
        cmd.cwd(home_dir);
    }

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|err| format!("启动本地 shell 失败: {err}"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|err| format!("打开本地终端输入流失败: {err}"))?;
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|err| format!("打开本地终端输出流失败: {err}"))?;

    {
        let mut terminals = state
            .inner
            .terminals
            .lock()
            .map_err(|_| "本地终端状态锁已损坏".to_string())?;
        terminals.insert(
            terminal_id.clone(),
            LocalTerminal {
                writer,
                child,
                master: pair.master,
            },
        );
    }

    let reader_terminal_id = terminal_id.clone();
    let reader_app = app.clone();
    let reader_state = state.inner.clone();
    thread::spawn(move || {
        let mut buffer = [0_u8; 8192];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(n) => {
                    let data = String::from_utf8_lossy(&buffer[..n]).to_string();
                    let _ = reader_app.emit(
                        "local-terminal-output",
                        LocalTerminalOutput {
                            terminal_id: reader_terminal_id.clone(),
                            data,
                        },
                    );
                }
                Err(_) => break,
            }
        }

        if let Ok(mut terminals) = reader_state.terminals.lock() {
            terminals.remove(&reader_terminal_id);
        }
        let _ = reader_app.emit(
            "local-terminal-exit",
            LocalTerminalExit {
                terminal_id: reader_terminal_id,
                code: None,
            },
        );
    });

    Ok(LocalTerminalOpenResponse { terminal_id })
}

#[tauri::command]
fn write_local_terminal(
    state: State<LocalTerminalState>,
    terminal_id: String,
    data: String,
) -> Result<(), String> {
    let mut terminals = state
        .inner
        .terminals
        .lock()
        .map_err(|_| "本地终端状态锁已损坏".to_string())?;
    let terminal = terminals
        .get_mut(&terminal_id)
        .ok_or_else(|| "本地终端不存在或已关闭".to_string())?;
    terminal
        .writer
        .write_all(data.as_bytes())
        .map_err(|err| format!("写入本地终端失败: {err}"))?;
    terminal
        .writer
        .flush()
        .map_err(|err| format!("刷新本地终端输入失败: {err}"))?;
    Ok(())
}

#[tauri::command]
fn resize_local_terminal(
    state: State<LocalTerminalState>,
    terminal_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let terminals = state
        .inner
        .terminals
        .lock()
        .map_err(|_| "本地终端状态锁已损坏".to_string())?;
    let terminal = terminals
        .get(&terminal_id)
        .ok_or_else(|| "本地终端不存在或已关闭".to_string())?;
    terminal
        .master
        .resize(PtySize {
            rows: rows.max(1),
            cols: cols.max(1),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|err| format!("调整本地终端大小失败: {err}"))?;
    Ok(())
}

#[tauri::command]
fn close_local_terminal(
    state: State<LocalTerminalState>,
    terminal_id: String,
) -> Result<(), String> {
    let mut terminal = {
        let mut terminals = state
            .inner
            .terminals
            .lock()
            .map_err(|_| "本地终端状态锁已损坏".to_string())?;
        terminals.remove(&terminal_id)
    };

    if let Some(ref mut terminal) = terminal {
        let _ = terminal.child.kill();
    }

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(LocalTerminalState::default())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            greet,
            get_app_info,
            get_system_info,
            open_local_terminal,
            write_local_terminal,
            resize_local_terminal,
            close_local_terminal
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
