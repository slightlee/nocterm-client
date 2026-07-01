use portable_pty::{native_pty_system, Child as PtyChild, CommandBuilder, MasterPty, PtySize};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::ffi::OsStr;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

const CREDENTIAL_SERVICE: &str = "nocterm.ssh";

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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TauriSshTerminalOpenResponse {
    terminal_id: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct TauriSshTerminalOutput {
    terminal_id: String,
    connection_id: String,
    data: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct TauriSshTerminalExit {
    terminal_id: String,
    connection_id: String,
    code: Option<i32>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ConnectionProfile {
    connection_id: String,
    connection_name: String,
    host: String,
    port: u16,
    username: String,
    auth_type: u8,
    group_id: Option<String>,
    remark: Option<String>,
    sync_mode: String,
    execution_target: String,
    #[serde(default)]
    remote_initial_path: Option<String>,
    #[serde(default)]
    icon: Option<String>,
    #[serde(default)]
    sort_order: Option<f64>,
    updated_at: u64,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ConnectionGroup {
    group_id: String,
    group_name: String,
    created_at: String,
    updated_at: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CredentialBinding {
    connection_id: String,
    credential_kind: String,
    credential_status: String,
    secret_ref: Option<String>,
    updated_at: u64,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeviceIdentity {
    device_id: String,
    sync_mode: String,
}

struct LocalTerminal {
    writer: Box<dyn Write + Send>,
    child: Box<dyn PtyChild + Send + Sync>,
    master: Box<dyn MasterPty + Send>,
}

struct TauriSshTerminal {
    writer: Box<dyn Write + Send>,
    child: Box<dyn PtyChild + Send + Sync>,
    master: Box<dyn MasterPty + Send>,
    secret_dir: Option<PathBuf>,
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

#[derive(Default)]
struct TauriSshTerminalState {
    inner: Arc<TauriSshTerminalInner>,
}

#[derive(Default)]
struct TauriSshTerminalInner {
    terminals: Mutex<HashMap<String, TauriSshTerminal>>,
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

#[cfg(target_os = "macos")]
fn read_system_secret(connection_id: &str, credential_kind: &str) -> Result<String, String> {
    let account = credential_account(connection_id, credential_kind);
    let output = Command::new("security")
        .args([
            "find-generic-password",
            "-s",
            CREDENTIAL_SERVICE,
            "-a",
            &account,
            "-w",
        ])
        .output()
        .map_err(|err| format!("读取 macOS Keychain 凭据失败: {err}"))?;
    if output.status.success() {
        let secret = String::from_utf8_lossy(&output.stdout).to_string();
        if secret.is_empty() {
            return Err("macOS Keychain 中的凭据为空，请重新绑定本机凭据".to_string());
        }
        return Ok(secret);
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    if stderr.contains("could not be found") || stderr.contains("specified item could not be found")
    {
        return Err(
            "macOS Keychain 中未找到该连接的本机凭据，请编辑连接重新选择私钥或切换为 SSH Agent"
                .to_string(),
        );
    }
    Err(stderr.trim().to_string())
}

#[cfg(not(target_os = "macos"))]
fn read_system_secret(_connection_id: &str, _credential_kind: &str) -> Result<String, String> {
    Err("当前平台暂未接入系统凭据读取".to_string())
}

fn find_connection_profile(
    app: &AppHandle,
    connection_id: &str,
) -> Result<ConnectionProfile, String> {
    let profiles: Vec<ConnectionProfile> = read_json(&profiles_path(app)?)?;
    profiles
        .into_iter()
        .find(|profile| profile.connection_id == connection_id)
        .ok_or_else(|| "本地连接配置不存在".to_string())
}

fn find_credential_binding(
    app: &AppHandle,
    connection_id: &str,
) -> Result<Option<CredentialBinding>, String> {
    let bindings: Vec<CredentialBinding> = read_json(&credential_bindings_path(app)?)?;
    Ok(bindings
        .into_iter()
        .find(|binding| binding.connection_id == connection_id))
}

fn ensure_tauri_ssh_credential(
    profile: &ConnectionProfile,
    binding: Option<&CredentialBinding>,
    non_interactive: bool,
) -> Result<(), String> {
    let has_private_key = binding
        .map(|item| {
            item.credential_kind == "private_key"
                && item.credential_status == "bound"
                && item
                    .secret_ref
                    .as_ref()
                    .is_some_and(|value| is_valid_private_key_ref(value))
        })
        .unwrap_or(false);
    let uses_ssh_agent = binding
        .map(|item| item.credential_kind == "ssh_agent" && item.credential_status == "bound")
        .unwrap_or(false);

    if has_private_key || uses_ssh_agent {
        return Ok(());
    }

    if profile.auth_type == 2 {
        return Err("本地客户端未绑定私钥或 ssh-agent；架构升级后无法读取后端数据库里的旧私钥，请编辑连接重新选择本机私钥或切换为 SSH Agent".to_string());
    }

    if non_interactive {
        return Err(
            "AI 命令执行不能使用交互式密码认证；请为该连接绑定本机私钥或 SSH Agent".to_string(),
        );
    }

    Ok(())
}

fn is_valid_private_key_ref(secret_ref: &str) -> bool {
    secret_ref.starts_with("keychain://")
        || secret_ref.starts_with('/')
        || secret_ref.as_bytes().get(1) == Some(&b':')
}

fn private_key_path_from_binding(binding: &CredentialBinding) -> Option<PathBuf> {
    if binding.credential_kind != "private_key" || binding.credential_status != "bound" {
        return None;
    }
    let secret_ref = binding.secret_ref.as_ref()?;
    if secret_ref.starts_with("keychain://") {
        return None;
    }
    let path = secret_ref.strip_prefix("file://").unwrap_or(secret_ref);
    if !is_valid_private_key_ref(path) {
        return None;
    }
    Some(PathBuf::from(path))
}

fn is_ssh_password_prompt(output: &str) -> bool {
    let normalized = output.to_ascii_lowercase();
    normalized.contains("password:") && !normalized.contains("passphrase")
}

fn ssh_secret_dir(terminal_id: &str) -> PathBuf {
    std::env::temp_dir().join(format!("nocterm-ssh-{terminal_id}"))
}

fn write_private_key_file(terminal_id: &str, private_key: &str) -> Result<PathBuf, String> {
    let dir = ssh_secret_dir(terminal_id);
    fs::create_dir_all(&dir).map_err(|err| format!("创建 SSH 临时凭据目录失败: {err}"))?;
    let path = dir.join("identity");
    fs::write(&path, private_key).map_err(|err| format!("写入 SSH 私钥失败: {err}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600))
            .map_err(|err| format!("设置 SSH 私钥权限失败: {err}"))?;
    }
    Ok(path)
}

fn build_tauri_ssh_command(
    app: &AppHandle,
    terminal_id: &str,
    connection_id: &str,
) -> Result<(CommandBuilder, Option<PathBuf>, Option<String>), String> {
    let profile = find_connection_profile(app, connection_id)?;
    let mut cmd = CommandBuilder::new("ssh");
    cmd.args([
        "-tt",
        "-p",
        &profile.port.to_string(),
        "-o",
        "ServerAliveInterval=30",
        "-o",
        "ServerAliveCountMax=3",
        "-o",
        "StrictHostKeyChecking=accept-new",
    ]);

    let mut secret_dir = None;
    let binding = find_credential_binding(app, connection_id)?;
    ensure_tauri_ssh_credential(&profile, binding.as_ref(), false)?;
    let saved_password = if profile.auth_type == 1 {
        cmd.args([
            "-o",
            "PreferredAuthentications=password,keyboard-interactive",
            "-o",
            "PubkeyAuthentication=no",
        ]);
        binding
            .as_ref()
            .filter(|item| item.credential_kind == "password" && item.credential_status == "bound")
            .map(|_| read_system_secret(connection_id, "password"))
            .transpose()?
    } else {
        None
    };
    let binding = if profile.auth_type == 1 {
        None
    } else {
        binding.as_ref()
    };
    if let Some(binding) = binding {
        if let Some(key_path) = private_key_path_from_binding(binding) {
            if !key_path.exists() {
                return Err(format!(
                    "本机私钥文件不存在: {}",
                    key_path.to_string_lossy()
                ));
            }
            cmd.args(["-i", key_path.to_string_lossy().as_ref()]);
        } else if binding.credential_kind == "private_key" && binding.credential_status == "bound" {
            let private_key = read_system_secret(connection_id, "private_key")?;
            let key_path = write_private_key_file(terminal_id, &private_key)?;
            cmd.args(["-i", key_path.to_string_lossy().as_ref()]);
            secret_dir = Some(ssh_secret_dir(terminal_id));
        }
    }
    let should_disable_password_prompt = binding
        .map(|item| item.credential_kind == "private_key" || item.credential_kind == "ssh_agent")
        .unwrap_or(false);
    if should_disable_password_prompt {
        cmd.args(["-o", "BatchMode=yes"]);
    }

    cmd.arg(format!("{}@{}", profile.username, profile.host));
    if let Some(remote_initial_path) = profile
        .remote_initial_path
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
    {
        if remote_initial_path.contains('\n') || remote_initial_path.contains('\r') {
            return Err("远程初始路径不能包含换行符".to_string());
        }
        let escaped_path = remote_initial_path.replace('\'', "'\"'\"'");
        cmd.arg(format!("cd '{escaped_path}' && exec ${{SHELL:-sh}} -l"));
    }
    Ok((cmd, secret_dir, saved_password))
}

#[tauri::command]
fn open_tauri_ssh_terminal(
    app: AppHandle,
    state: State<TauriSshTerminalState>,
    connection_id: String,
    cols: u16,
    rows: u16,
) -> Result<TauriSshTerminalOpenResponse, String> {
    let cols = cols.max(1);
    let rows = rows.max(1);
    let terminal_id = format!(
        "tauri-ssh-{}",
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
        .map_err(|err| format!("创建 SSH PTY 失败: {err}"))?;

    let (cmd, secret_dir, saved_password) =
        build_tauri_ssh_command(&app, &terminal_id, &connection_id)?;
    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|err| format!("启动 SSH 进程失败: {err}"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|err| format!("打开 SSH 输入流失败: {err}"))?;
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|err| format!("打开 SSH 输出流失败: {err}"))?;

    {
        let mut terminals = state
            .inner
            .terminals
            .lock()
            .map_err(|_| "SSH 终端状态锁已损坏".to_string())?;
        terminals.insert(
            terminal_id.clone(),
            TauriSshTerminal {
                writer,
                child,
                master: pair.master,
                secret_dir: secret_dir.clone(),
            },
        );
    }

    let reader_terminal_id = terminal_id.clone();
    let reader_connection_id = connection_id.clone();
    let reader_app = app.clone();
    let reader_state = state.inner.clone();
    thread::spawn(move || {
        let mut buffer = [0_u8; 8192];
        let mut saved_password = saved_password;
        let mut password_prompt_buffer = String::new();
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(n) => {
                    let data = String::from_utf8_lossy(&buffer[..n]).to_string();
                    if let Some(password) = saved_password.as_ref() {
                        password_prompt_buffer.push_str(&data);
                        if password_prompt_buffer.len() > 512 {
                            let start = password_prompt_buffer.len() - 512;
                            password_prompt_buffer = password_prompt_buffer[start..].to_string();
                        }
                        if is_ssh_password_prompt(&password_prompt_buffer) {
                            if let Ok(mut terminals) = reader_state.terminals.lock() {
                                if let Some(terminal) = terminals.get_mut(&reader_terminal_id) {
                                    let _ = terminal.writer.write_all(password.as_bytes());
                                    let _ = terminal.writer.write_all(b"\r");
                                    let _ = terminal.writer.flush();
                                }
                            }
                            saved_password = None;
                            password_prompt_buffer.clear();
                        }
                    }
                    let _ = reader_app.emit(
                        "tauri-ssh-terminal-output",
                        TauriSshTerminalOutput {
                            terminal_id: reader_terminal_id.clone(),
                            connection_id: reader_connection_id.clone(),
                            data,
                        },
                    );
                }
                Err(_) => break,
            }
        }

        let secret_dir = if let Ok(mut terminals) = reader_state.terminals.lock() {
            terminals
                .remove(&reader_terminal_id)
                .and_then(|terminal| terminal.secret_dir)
        } else {
            None
        };
        if let Some(dir) = secret_dir {
            let _ = fs::remove_dir_all(dir);
        }
        let _ = reader_app.emit(
            "tauri-ssh-terminal-exit",
            TauriSshTerminalExit {
                terminal_id: reader_terminal_id,
                connection_id: reader_connection_id,
                code: None,
            },
        );
    });

    Ok(TauriSshTerminalOpenResponse { terminal_id })
}

#[tauri::command]
fn write_tauri_ssh_terminal(
    state: State<TauriSshTerminalState>,
    terminal_id: String,
    data: String,
) -> Result<(), String> {
    let mut terminals = state
        .inner
        .terminals
        .lock()
        .map_err(|_| "SSH 终端状态锁已损坏".to_string())?;
    let terminal = terminals
        .get_mut(&terminal_id)
        .ok_or_else(|| "SSH 终端不存在或已关闭".to_string())?;
    terminal
        .writer
        .write_all(data.as_bytes())
        .map_err(|err| format!("写入 SSH 终端失败: {err}"))?;
    terminal
        .writer
        .flush()
        .map_err(|err| format!("刷新 SSH 终端输入失败: {err}"))?;
    Ok(())
}

#[tauri::command]
fn resize_tauri_ssh_terminal(
    state: State<TauriSshTerminalState>,
    terminal_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let terminals = state
        .inner
        .terminals
        .lock()
        .map_err(|_| "SSH 终端状态锁已损坏".to_string())?;
    let terminal = terminals
        .get(&terminal_id)
        .ok_or_else(|| "SSH 终端不存在或已关闭".to_string())?;
    terminal
        .master
        .resize(PtySize {
            rows: rows.max(1),
            cols: cols.max(1),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|err| format!("调整 SSH 终端大小失败: {err}"))?;
    Ok(())
}

#[tauri::command]
fn close_tauri_ssh_terminal(
    state: State<TauriSshTerminalState>,
    terminal_id: String,
) -> Result<(), String> {
    let mut terminal = {
        let mut terminals = state
            .inner
            .terminals
            .lock()
            .map_err(|_| "SSH 终端状态锁已损坏".to_string())?;
        terminals.remove(&terminal_id)
    };

    if let Some(ref mut terminal) = terminal {
        let _ = terminal.child.kill();
        if let Some(dir) = terminal.secret_dir.take() {
            let _ = fs::remove_dir_all(dir);
        }
    }
    Ok(())
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or_default()
}

fn local_store_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("获取本地数据目录失败: {err}"))?
        .join("local-store");
    fs::create_dir_all(&dir).map_err(|err| format!("创建本地数据目录失败: {err}"))?;
    Ok(dir)
}

fn read_json<T>(path: &Path) -> Result<T, String>
where
    T: DeserializeOwned + Default,
{
    if !path.exists() {
        return Ok(T::default());
    }
    let content = fs::read_to_string(path).map_err(|err| format!("读取本地数据失败: {err}"))?;
    serde_json::from_str(&content).map_err(|err| format!("解析本地数据失败: {err}"))
}

fn write_json<T>(path: &Path, value: &T) -> Result<(), String>
where
    T: Serialize,
{
    let content =
        serde_json::to_string_pretty(value).map_err(|err| format!("序列化本地数据失败: {err}"))?;
    fs::write(path, content).map_err(|err| format!("写入本地数据失败: {err}"))
}

fn profiles_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(local_store_dir(app)?.join("connection_profiles.json"))
}

fn groups_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(local_store_dir(app)?.join("connection_groups.json"))
}

fn credential_bindings_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(local_store_dir(app)?.join("credential_bindings.json"))
}

fn device_identity_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(local_store_dir(app)?.join("device_identity.json"))
}

fn credential_account(connection_id: &str, credential_kind: &str) -> String {
    format!("{connection_id}:{credential_kind}")
}

fn credential_secret_ref(connection_id: &str, credential_kind: &str) -> String {
    format!(
        "keychain://{CREDENTIAL_SERVICE}/{}",
        credential_account(connection_id, credential_kind)
    )
}

fn ensure_supported_credential_kind(credential_kind: &str) -> Result<(), String> {
    match credential_kind {
        "password" | "private_key" | "ssh_agent" => Ok(()),
        _ => Err("不支持的凭据类型".to_string()),
    }
}

fn upsert_binding(app: &AppHandle, binding: CredentialBinding) -> Result<(), String> {
    let path = credential_bindings_path(app)?;
    let mut bindings: Vec<CredentialBinding> = read_json(&path)?;
    let mut next_binding = binding;
    next_binding.updated_at = now_millis();
    if let Some(existing) = bindings
        .iter_mut()
        .find(|item| item.connection_id == next_binding.connection_id)
    {
        *existing = next_binding;
    } else {
        bindings.push(next_binding);
    }
    write_json(&path, &bindings)
}

#[cfg(target_os = "macos")]
fn store_system_secret(
    connection_id: &str,
    credential_kind: &str,
    secret: &str,
) -> Result<(), String> {
    if secret.is_empty() {
        return Err("凭据内容不能为空".to_string());
    }
    let account = credential_account(connection_id, credential_kind);
    let output = Command::new("security")
        .args([
            "add-generic-password",
            "-U",
            "-s",
            CREDENTIAL_SERVICE,
            "-a",
            &account,
            "-w",
            secret,
        ])
        .output()
        .map_err(|err| format!("写入 macOS Keychain 失败: {err}"))?;
    if output.status.success() {
        return Ok(());
    }
    Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
}

#[cfg(not(target_os = "macos"))]
fn store_system_secret(
    _connection_id: &str,
    _credential_kind: &str,
    _secret: &str,
) -> Result<(), String> {
    Err("当前平台暂未接入系统凭据存储".to_string())
}

#[cfg(target_os = "macos")]
fn delete_system_secret(connection_id: &str, credential_kind: &str) -> Result<(), String> {
    let account = credential_account(connection_id, credential_kind);
    let output = Command::new("security")
        .args([
            "delete-generic-password",
            "-s",
            CREDENTIAL_SERVICE,
            "-a",
            &account,
        ])
        .output()
        .map_err(|err| format!("删除 macOS Keychain 凭据失败: {err}"))?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    if stderr.contains("could not be found") {
        return Ok(());
    }
    Err(stderr.trim().to_string())
}

#[cfg(not(target_os = "macos"))]
fn delete_system_secret(_connection_id: &str, _credential_kind: &str) -> Result<(), String> {
    Ok(())
}

#[tauri::command]
fn get_device_identity(app: AppHandle) -> Result<DeviceIdentity, String> {
    let path = device_identity_path(&app)?;
    let mut identity: DeviceIdentity = read_json(&path)?;
    if identity.device_id.is_empty() {
        identity = DeviceIdentity {
            device_id: format!("local-{}-{}", now_millis(), std::process::id()),
            sync_mode: "local_only".to_string(),
        };
        write_json(&path, &identity)?;
    }
    Ok(identity)
}

#[tauri::command]
fn list_connection_profiles(app: AppHandle) -> Result<Vec<ConnectionProfile>, String> {
    read_json(&profiles_path(&app)?)
}

#[tauri::command]
fn upsert_connection_profile(app: AppHandle, profile: ConnectionProfile) -> Result<(), String> {
    let path = profiles_path(&app)?;
    let mut profiles: Vec<ConnectionProfile> = read_json(&path)?;
    let mut next_profile = profile;
    next_profile.updated_at = now_millis();
    if let Some(existing) = profiles
        .iter_mut()
        .find(|item| item.connection_id == next_profile.connection_id)
    {
        *existing = next_profile;
    } else {
        profiles.push(next_profile);
    }
    write_json(&path, &profiles)
}

#[tauri::command]
fn delete_connection_profile(app: AppHandle, connection_id: String) -> Result<(), String> {
    let path = profiles_path(&app)?;
    let mut profiles: Vec<ConnectionProfile> = read_json(&path)?;
    profiles.retain(|profile| profile.connection_id != connection_id);
    write_json(&path, &profiles)
}

#[tauri::command]
fn list_connection_groups(app: AppHandle) -> Result<Vec<ConnectionGroup>, String> {
    read_json(&groups_path(&app)?)
}

#[tauri::command]
fn upsert_connection_group(app: AppHandle, group: ConnectionGroup) -> Result<(), String> {
    let path = groups_path(&app)?;
    let mut groups: Vec<ConnectionGroup> = read_json(&path)?;
    if let Some(existing) = groups
        .iter_mut()
        .find(|item| item.group_id == group.group_id)
    {
        *existing = group;
    } else {
        groups.push(group);
    }
    write_json(&path, &groups)
}

#[tauri::command]
fn delete_connection_group(app: AppHandle, group_id: String) -> Result<(), String> {
    let path = groups_path(&app)?;
    let mut groups: Vec<ConnectionGroup> = read_json(&path)?;
    groups.retain(|group| group.group_id != group_id);
    write_json(&path, &groups)
}

#[tauri::command]
fn list_credential_bindings(app: AppHandle) -> Result<Vec<CredentialBinding>, String> {
    read_json(&credential_bindings_path(&app)?)
}

#[tauri::command]
fn upsert_credential_binding(app: AppHandle, binding: CredentialBinding) -> Result<(), String> {
    upsert_binding(&app, binding)
}

#[tauri::command]
fn upsert_credential_secret(
    app: AppHandle,
    connection_id: String,
    credential_kind: String,
    secret: String,
) -> Result<CredentialBinding, String> {
    ensure_supported_credential_kind(&credential_kind)?;
    store_system_secret(&connection_id, &credential_kind, &secret)?;
    let stored_secret = read_system_secret(&connection_id, &credential_kind)?;
    if stored_secret.is_empty() {
        return Err("凭据已写入但无法从系统凭据库读回，请重新绑定".to_string());
    }
    for stale_kind in ["password", "private_key", "ssh_agent"] {
        if stale_kind != credential_kind {
            let _ = delete_system_secret(&connection_id, stale_kind);
        }
    }

    let binding = CredentialBinding {
        connection_id: connection_id.clone(),
        credential_kind: credential_kind.clone(),
        credential_status: "bound".to_string(),
        secret_ref: Some(credential_secret_ref(&connection_id, &credential_kind)),
        updated_at: now_millis(),
    };
    upsert_binding(&app, binding.clone())?;
    Ok(binding)
}

#[tauri::command]
fn delete_credential_binding(app: AppHandle, connection_id: String) -> Result<(), String> {
    for credential_kind in ["password", "private_key", "ssh_agent"] {
        let _ = delete_system_secret(&connection_id, credential_kind);
    }
    let path = credential_bindings_path(&app)?;
    let mut bindings: Vec<CredentialBinding> = read_json(&path)?;
    bindings.retain(|binding| binding.connection_id != connection_id);
    write_json(&path, &bindings)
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
        .manage(TauriSshTerminalState::default())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            greet,
            get_app_info,
            get_system_info,
            get_device_identity,
            list_connection_profiles,
            upsert_connection_profile,
            delete_connection_profile,
            list_connection_groups,
            upsert_connection_group,
            delete_connection_group,
            list_credential_bindings,
            upsert_credential_binding,
            upsert_credential_secret,
            delete_credential_binding,
            open_tauri_ssh_terminal,
            write_tauri_ssh_terminal,
            resize_tauri_ssh_terminal,
            close_tauri_ssh_terminal,
            open_local_terminal,
            write_local_terminal,
            resize_local_terminal,
            close_local_terminal
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
