use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::ffi::OsStr;
use std::fs;
use std::io::{Read, Write};
use std::path::Path;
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

enum LocalShellKind {
    Zsh,
    Bash,
    Fish,
    PowerShell,
    Cmd,
    Unknown,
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

fn shell_name(shell: &str) -> String {
    Path::new(shell)
        .file_name()
        .and_then(OsStr::to_str)
        .unwrap_or(shell)
        .to_ascii_lowercase()
}

fn detect_shell(shell: &str) -> LocalShellKind {
    let name = shell_name(shell);
    if name == "zsh" {
        LocalShellKind::Zsh
    } else if name == "bash" {
        LocalShellKind::Bash
    } else if name == "fish" {
        LocalShellKind::Fish
    } else if name == "pwsh" || name == "powershell" || name == "powershell.exe" {
        LocalShellKind::PowerShell
    } else if name == "cmd" || name == "cmd.exe" {
        LocalShellKind::Cmd
    } else {
        LocalShellKind::Unknown
    }
}

fn shell_integration_dir(terminal_id: &str) -> std::path::PathBuf {
    std::env::temp_dir().join(format!("nocterm-shell-{terminal_id}"))
}

fn osc7_unix_hook() -> &'static str {
    r#"
__nocterm_osc7() {
  printf '\033]7;file://%s%s\007' "${HOST:-${HOSTNAME:-$(hostname 2>/dev/null)}}" "$PWD"
}
"#
}

fn build_local_shell_command(shell: &str, terminal_id: &str) -> Result<CommandBuilder, String> {
    let mut cmd = CommandBuilder::new(shell);

    match detect_shell(shell) {
        LocalShellKind::Zsh => {
            let dir = shell_integration_dir(terminal_id);
            fs::create_dir_all(&dir)
                .map_err(|err| format!("创建本地 shell 集成目录失败: {err}"))?;
            let zshrc = dir.join(".zshrc");
            let user_zshrc = r#"
if [ -r "$HOME/.zshrc" ]; then
  source "$HOME/.zshrc"
fi
"#;
            let hook = format!(
                r#"{user_zshrc}
{}
autoload -Uz add-zsh-hook 2>/dev/null
if typeset -f add-zsh-hook >/dev/null 2>&1; then
  add-zsh-hook precmd __nocterm_osc7
else
  precmd_functions+=(__nocterm_osc7)
fi
__nocterm_osc7
"#,
                osc7_unix_hook()
            );
            fs::write(&zshrc, hook).map_err(|err| format!("写入 zsh 集成脚本失败: {err}"))?;
            cmd.env("ZDOTDIR", dir.as_os_str());
            cmd.arg("-i");
        }
        LocalShellKind::Bash => {
            let dir = shell_integration_dir(terminal_id);
            fs::create_dir_all(&dir)
                .map_err(|err| format!("创建本地 shell 集成目录失败: {err}"))?;
            let bashrc = dir.join("bashrc");
            let hook = format!(
                r#"
if [ -r "$HOME/.bashrc" ]; then
  source "$HOME/.bashrc"
fi
{}
if declare -p PROMPT_COMMAND 2>/dev/null | grep -q '^declare \-[^ ]*a'; then
  PROMPT_COMMAND=(__nocterm_osc7 "${{PROMPT_COMMAND[@]}}")
elif [ -n "$PROMPT_COMMAND" ]; then
  PROMPT_COMMAND="__nocterm_osc7; $PROMPT_COMMAND"
else
  PROMPT_COMMAND="__nocterm_osc7"
fi
__nocterm_osc7
"#,
                osc7_unix_hook()
            );
            fs::write(&bashrc, hook).map_err(|err| format!("写入 bash 集成脚本失败: {err}"))?;
            cmd.args(["--init-file", bashrc.to_string_lossy().as_ref(), "-i"]);
        }
        LocalShellKind::Fish => {
            cmd.args([
                "-C",
                r#"function __nocterm_osc7 --on-event fish_prompt; printf '\e]7;file://%s%s\a' (hostname) $PWD; end; __nocterm_osc7"#,
            ]);
        }
        LocalShellKind::PowerShell => {
            cmd.args([
                "-NoExit",
                "-Command",
                r#"$__nocterm_original_prompt = (Get-Command prompt -CommandType Function).ScriptBlock; function global:prompt { $p = (Get-Location).ProviderPath -replace '\\','/'; if ($p -match '^[A-Za-z]:') { $p = '/' + $p }; Write-Host -NoNewline "`e]7;file://$env:COMPUTERNAME$p`a"; & $__nocterm_original_prompt }"#,
            ]);
        }
        LocalShellKind::Cmd | LocalShellKind::Unknown => {}
    }

    Ok(cmd)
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

    let shell = default_shell();
    let mut cmd = build_local_shell_command(&shell, &terminal_id)?;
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
        let _ = fs::remove_dir_all(shell_integration_dir(&reader_terminal_id));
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
    let _ = fs::remove_dir_all(shell_integration_dir(&terminal_id));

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
