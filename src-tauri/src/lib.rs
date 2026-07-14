use portable_pty::{native_pty_system, Child as PtyChild, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::ffi::OsStr;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

mod local_db;
mod monitor_metrics;

use local_db::{
    AiModelProfile, ConnectionGroup, ConnectionProfile, CredentialBinding, DeviceIdentity,
    LocalDbState, MonitorScopeConfig,
};
use monitor_metrics::{parse_server_metrics_snapshot, ServerMetrics};

const CREDENTIAL_SERVICE: &str = "nocterm.ssh";
/// 自定义 AI 模型 API Key 使用独立 Keychain service，与 SSH 凭据隔离
const AI_CREDENTIAL_SERVICE: &str = "nocterm.ai";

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
struct LocalFileEntry {
    name: String,
    path: String,
    is_dir: bool,
    size: Option<u64>,
    modified_at: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalDirectoryListing {
    path: String,
    parent: Option<String>,
    entries: Vec<LocalFileEntry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RemoteFileEntry {
    name: String,
    is_dir: bool,
    size: Option<u64>,
    modified_at: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RemoteDirectoryListing {
    path: String,
    parent: Option<String>,
    entries: Vec<RemoteFileEntry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileTransferStartResponse {
    task_id: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct FileTransferProgress {
    task_id: String,
    direction: String,
    file_name: String,
    transferred: u64,
    total: u64,
    status: String,
    error: Option<String>,
}

#[derive(Clone, Copy)]
enum SftpErrorCode {
    PasswordUnsupported,
    AuthFailed,
    HostKeyFailed,
    Timeout,
    ConnectionRefused,
    HostUnreachable,
    HostResolveFailed,
    PathMissing,
    PermissionDenied,
    InvalidPath,
    LocalCredentialMissing,
    Unknown,
}

impl SftpErrorCode {
    fn as_str(self) -> &'static str {
        match self {
            SftpErrorCode::PasswordUnsupported => "passwordUnsupported",
            SftpErrorCode::AuthFailed => "authFailed",
            SftpErrorCode::HostKeyFailed => "hostKeyFailed",
            SftpErrorCode::Timeout => "timeout",
            SftpErrorCode::ConnectionRefused => "connectionRefused",
            SftpErrorCode::HostUnreachable => "hostUnreachable",
            SftpErrorCode::HostResolveFailed => "hostResolveFailed",
            SftpErrorCode::PathMissing => "pathMissing",
            SftpErrorCode::PermissionDenied => "permissionDenied",
            SftpErrorCode::InvalidPath => "invalidPath",
            SftpErrorCode::LocalCredentialMissing => "localCredentialMissing",
            SftpErrorCode::Unknown => "unknown",
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalTerminalOpenResponse {
    terminal_id: String,
    platform: String,
    shell: String,
    arch: String,
    os_version: Option<String>,
    user: Option<String>,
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

#[derive(Default)]
struct FileTransferState {
    cancel_flags: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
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

fn resolve_local_path(path: Option<String>) -> Result<PathBuf, String> {
    let raw_path = path.unwrap_or_else(|| "~".to_string());
    if raw_path == "~" {
        return dirs::home_dir().ok_or_else(|| "无法定位用户主目录".to_string());
    }
    if let Some(rest) = raw_path.strip_prefix("~/") {
        let home = dirs::home_dir().ok_or_else(|| "无法定位用户主目录".to_string())?;
        return Ok(home.join(rest));
    }
    Ok(PathBuf::from(raw_path))
}

#[tauri::command]
fn list_local_dir(path: Option<String>) -> Result<LocalDirectoryListing, String> {
    let dir_path = resolve_local_path(path)?;
    if !dir_path.is_dir() {
        return Err("目标路径不是目录".to_string());
    }

    let mut entries = Vec::new();
    for entry in fs::read_dir(&dir_path).map_err(|err| format!("读取本地目录失败: {err}"))?
    {
        let entry = entry.map_err(|err| format!("读取本地目录项失败: {err}"))?;
        let entry_path = entry.path();
        let metadata = entry
            .metadata()
            .map_err(|err| format!("读取本地文件信息失败: {err}"))?;
        let modified_at = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_secs());

        entries.push(LocalFileEntry {
            name: entry.file_name().to_string_lossy().to_string(),
            path: entry_path.to_string_lossy().to_string(),
            is_dir: metadata.is_dir(),
            size: if metadata.is_dir() {
                None
            } else {
                Some(metadata.len())
            },
            modified_at,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(LocalDirectoryListing {
        path: dir_path.to_string_lossy().to_string(),
        parent: dir_path
            .parent()
            .map(|path| path.to_string_lossy().to_string()),
        entries,
    })
}

#[tauri::command]
fn list_remote_dir(
    app: AppHandle,
    connection_id: String,
    path: Option<String>,
) -> Result<RemoteDirectoryListing, String> {
    let requested_path = path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(".");
    if requested_path.contains('\n') || requested_path.contains('\r') {
        return Err(sftp_error(
            SftpErrorCode::InvalidPath,
            "远程路径不能包含换行符",
        ));
    }

    let command_id = format!("sftp-list-{}-{}", now_millis(), std::process::id());
    let (mut cmd, secret_dir) = build_ssh_process_command(&app, &command_id, &connection_id)?;
    let quoted_path = shell_quote(requested_path);
    let remote_script = format!(
        r#"cd -- {quoted_path} || exit 12
printf '__NOCTERM_PWD__\t%s\n' "$(pwd -P)"
for p in ./* ./.[!.]* ./..?*; do
  [ -e "$p" ] || continue
  name=${{p#./}}
  if [ -d "$p" ]; then
    kind=d
    size=
  else
    kind=f
    size=$(wc -c < "$p" 2>/dev/null | tr -d ' ')
  fi
  modified=$(stat -c %Y "$p" 2>/dev/null || stat -f %m "$p" 2>/dev/null || printf 0)
  printf '__NOCTERM_ENTRY__\t%s\t%s\t%s\t%s\n' "$name" "$kind" "$size" "$modified"
done"#
    );
    cmd.arg(remote_script);

    let output = cmd
        .output()
        .map_err(|err| format!("执行远程目录读取失败: {err}"));
    if let Some(dir) = secret_dir {
        let _ = fs::remove_dir_all(dir);
    }
    let output = output?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(sftp_command_failure(
            "读取远程目录",
            output.status.code(),
            stderr,
        ));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut remote_path = requested_path.to_string();
    let mut entries = Vec::new();
    for line in stdout.lines() {
        if let Some(value) = line.strip_prefix("__NOCTERM_PWD__\t") {
            remote_path = value.to_string();
            continue;
        }
        let Some(value) = line.strip_prefix("__NOCTERM_ENTRY__\t") else {
            continue;
        };
        let mut parts = value.splitn(4, '\t');
        let Some(name) = parts.next() else {
            continue;
        };
        let Some(kind) = parts.next() else {
            continue;
        };
        let size = parts.next().and_then(|value| {
            if value.is_empty() {
                None
            } else {
                value.parse::<u64>().ok()
            }
        });
        let modified_at = parts.next().and_then(|value| value.parse::<u64>().ok());
        entries.push(RemoteFileEntry {
            name: name.to_string(),
            is_dir: kind == "d",
            size,
            modified_at,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(RemoteDirectoryListing {
        parent: parent_remote_path(&remote_path),
        path: remote_path,
        entries,
    })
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
    app.state::<LocalDbState>()
        .get_profile(connection_id)?
        .ok_or_else(|| "本地连接配置不存在".to_string())
}

fn find_credential_binding(
    app: &AppHandle,
    connection_id: &str,
) -> Result<Option<CredentialBinding>, String> {
    app.state::<LocalDbState>().get_binding(connection_id)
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
    let has_saved_password = binding
        .map(|item| item.credential_kind == "password" && item.credential_status == "bound")
        .unwrap_or(false);

    if has_private_key || uses_ssh_agent || (profile.auth_type == 1 && has_saved_password) {
        return Ok(());
    }

    if profile.auth_type == 2 {
        return Err("本地客户端未绑定私钥或 ssh-agent；架构升级后无法读取后端数据库里的旧私钥，请编辑连接重新选择本机私钥或切换为 SSH Agent".to_string());
    }

    if non_interactive {
        return Err(
            "非交互 SSH 命令缺少本机保存的密码凭据；请编辑连接重新保存密码、绑定私钥或使用 SSH Agent".to_string(),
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

fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\"'\"'"))
}

fn parent_remote_path(path: &str) -> Option<String> {
    let path = path.trim_end_matches('/');
    if path.is_empty() || path == "/" {
        return None;
    }
    let parent = path
        .rsplit_once('/')
        .map(|(parent, _)| parent)
        .unwrap_or("/");
    if parent.is_empty() {
        Some("/".to_string())
    } else {
        Some(parent.to_string())
    }
}

fn ssh_control_path(connection_id: &str) -> PathBuf {
    let mut hasher = DefaultHasher::new();
    connection_id.hash(&mut hasher);
    PathBuf::from(format!("/tmp/nct-ssh-{:x}", hasher.finish()))
}

fn build_ssh_process_command(
    app: &AppHandle,
    command_id: &str,
    connection_id: &str,
) -> Result<(Command, Option<PathBuf>), String> {
    build_ssh_process_command_with_timeout(app, command_id, connection_id, 6)
}

fn build_ssh_process_command_with_timeout(
    app: &AppHandle,
    command_id: &str,
    connection_id: &str,
    connect_timeout_seconds: u8,
) -> Result<(Command, Option<PathBuf>), String> {
    let profile = find_connection_profile(app, connection_id).map_err(normalize_sftp_error)?;
    let binding = find_credential_binding(app, connection_id).map_err(normalize_sftp_error)?;
    ensure_tauri_ssh_credential(&profile, binding.as_ref(), true).map_err(normalize_sftp_error)?;

    let mut cmd = Command::new("ssh");
    let control_path = format!(
        "ControlPath={}",
        ssh_control_path(connection_id).to_string_lossy()
    );
    let connect_timeout = format!("ConnectTimeout={connect_timeout_seconds}");
    cmd.args([
        "-p",
        &profile.port.to_string(),
        "-o",
        &connect_timeout,
        "-o",
        "ServerAliveInterval=30",
        "-o",
        "ServerAliveCountMax=3",
        "-o",
        "StrictHostKeyChecking=accept-new",
        "-o",
        "ControlMaster=auto",
        "-o",
        "ControlPersist=120",
        "-o",
        &control_path,
    ]);

    let mut secret_dir = None;
    let binding = binding.as_ref();
    if profile.auth_type == 1 {
        let password = binding
            .filter(|item| item.credential_kind == "password" && item.credential_status == "bound")
            .map(|_| read_system_secret(connection_id, "password"))
            .transpose()
            .map_err(normalize_sftp_error)?
            .ok_or_else(|| {
                sftp_error(
                    SftpErrorCode::LocalCredentialMissing,
                    "本机未保存该连接的密码凭据，请编辑连接重新保存密码、绑定私钥或使用 SSH Agent",
                )
            })?;
        let (askpass_dir, askpass_path) =
            write_askpass_files(command_id, &password).map_err(normalize_sftp_error)?;
        cmd.args([
            "-o",
            "PreferredAuthentications=password,keyboard-interactive",
            "-o",
            "PubkeyAuthentication=no",
            "-o",
            "NumberOfPasswordPrompts=1",
        ]);
        cmd.env("SSH_ASKPASS", askpass_path)
            .env("SSH_ASKPASS_REQUIRE", "force")
            .env(
                "NOCTERM_ASKPASS_PASSWORD_FILE",
                askpass_dir.join("password"),
            )
            .env("DISPLAY", "nocterm")
            .stdin(Stdio::null());
        secret_dir = Some(askpass_dir);
    } else if let Some(binding) = binding {
        if let Some(key_path) = private_key_path_from_binding(binding) {
            if !key_path.exists() {
                return Err(sftp_error(
                    SftpErrorCode::LocalCredentialMissing,
                    format!("本机私钥文件不存在: {}", key_path.to_string_lossy()),
                ));
            }
            cmd.args(["-i", key_path.to_string_lossy().as_ref()]);
        } else if binding.credential_kind == "private_key" && binding.credential_status == "bound" {
            let private_key =
                read_system_secret(connection_id, "private_key").map_err(normalize_sftp_error)?;
            let key_path =
                write_private_key_file(command_id, &private_key).map_err(normalize_sftp_error)?;
            cmd.args(["-i", key_path.to_string_lossy().as_ref()]);
            secret_dir = Some(ssh_secret_dir(command_id));
        }
    }
    if profile.auth_type != 1 {
        cmd.args(["-o", "BatchMode=yes"]);
    }
    cmd.arg(format!("{}@{}", profile.username, profile.host));

    Ok((cmd, secret_dir))
}

fn join_remote_path(dir: &str, name: &str) -> String {
    if dir == "/" {
        format!("/{name}")
    } else {
        format!("{}/{}", dir.trim_end_matches('/'), name)
    }
}

fn transfer_temp_name(name: &str, task_id: &str, suffix: &str) -> String {
    format!(".{name}.nocterm-{task_id}.{suffix}")
}

fn remove_path_if_exists(path: &Path) {
    if path.is_dir() {
        let _ = fs::remove_dir_all(path);
    } else {
        let _ = fs::remove_file(path);
    }
}

fn replace_local_path(source: &Path, target: &Path) -> Result<(), String> {
    if source.is_dir() || target.is_dir() {
        remove_path_if_exists(target);
    }
    fs::rename(source, target).map_err(|err| format!("替换本地目标失败: {err}"))
}

fn remote_upload_temp_path(remote_dir: &str, name: &str, task_id: &str, is_dir: bool) -> String {
    join_remote_path(
        remote_dir,
        &transfer_temp_name(name, task_id, if is_dir { "partial" } else { "part" }),
    )
}

fn remote_upload_receive_command(remote_temp_path: &str, is_dir: bool) -> String {
    if is_dir {
        format!(
            "set -e; tmp={}; rm -rf -- \"$tmp\"; mkdir -- \"$tmp\"; cleanup() {{ code=$?; if [ \"$code\" -ne 0 ]; then rm -rf -- \"$tmp\"; fi; exit \"$code\"; }}; trap cleanup EXIT HUP INT TERM; tar -xpf - -C \"$tmp\"; trap - EXIT HUP INT TERM",
            shell_quote(remote_temp_path)
        )
    } else {
        format!(
            "set -e; part={}; rm -f -- \"$part\"; cleanup() {{ code=$?; if [ \"$code\" -ne 0 ]; then rm -f -- \"$part\"; fi; exit \"$code\"; }}; trap cleanup EXIT HUP INT TERM; cat > \"$part\"; trap - EXIT HUP INT TERM",
            shell_quote(remote_temp_path)
        )
    }
}

fn remote_upload_commit_command(
    remote_temp_path: &str,
    remote_dir: &str,
    name: &str,
    is_dir: bool,
) -> String {
    let target_path = join_remote_path(remote_dir, name);
    if is_dir {
        format!(
            "set -e; tmp={}; target={}; rm -rf -- \"$target\"; mv -- \"$tmp\"/{} \"$target\"; rmdir \"$tmp\" 2>/dev/null || true",
            shell_quote(remote_temp_path),
            shell_quote(&target_path),
            shell_quote(name)
        )
    } else {
        format!(
            "set -e; part={}; target={}; mv -f -- \"$part\" \"$target\"",
            shell_quote(remote_temp_path),
            shell_quote(&target_path)
        )
    }
}

fn remote_cleanup_command(remote_temp_path: &str) -> String {
    format!("rm -rf -- {}", shell_quote(remote_temp_path))
}

fn run_remote_command(
    app: &AppHandle,
    connection_id: &str,
    command_id: &str,
    script: &str,
) -> Result<(), String> {
    let (mut cmd, secret_dir) = build_ssh_process_command(app, command_id, connection_id)?;
    cmd.arg(script);
    let output = cmd
        .output()
        .map_err(|err| format!("执行远程命令失败: {err}"));
    if let Some(dir) = secret_dir {
        let _ = fs::remove_dir_all(dir);
    }
    let output = output?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(sftp_command_failure(
        "执行远程命令",
        output.status.code(),
        stderr,
    ))
}

const MONITOR_COLLECT_SCRIPT: &str = r#"set -e
export LC_ALL=C
printf '__NOCTERM_OS__\n'
cat /etc/os-release 2>/dev/null || true
printf '__NOCTERM_UNAME__\n'
uname -srmo 2>/dev/null || uname -a 2>/dev/null || true
printf '__NOCTERM_CPUINFO__\n'
grep -m 1 '^model name' /proc/cpuinfo 2>/dev/null || true
grep -c '^processor' /proc/cpuinfo 2>/dev/null || true
printf '__NOCTERM_NET1__\n'
cat /proc/net/dev 2>/dev/null || true
printf '__NOCTERM_CPU1__\n'
head -n 1 /proc/stat 2>/dev/null || true
sleep 1
printf '__NOCTERM_CPU2__\n'
head -n 1 /proc/stat 2>/dev/null || true
sleep 1
printf '__NOCTERM_CPU3__\n'
head -n 1 /proc/stat 2>/dev/null || true
printf '__NOCTERM_MEM__\n'
cat /proc/meminfo 2>/dev/null || true
printf '__NOCTERM_LOAD__\n'
cat /proc/loadavg 2>/dev/null || true
printf '__NOCTERM_UPTIME__\n'
cat /proc/uptime 2>/dev/null || true
printf '__NOCTERM_DISK__\n'
df -P -k / 2>/dev/null || true
printf '__NOCTERM_DISKALL__\n'
df -PT -k 2>/dev/null || df -P -k 2>/dev/null || true
printf '__NOCTERM_INODE__\n'
df -PT -i 2>/dev/null || df -P -i 2>/dev/null || true
printf '__NOCTERM_PROC__\n'
printf 'processes '
ps -e --no-headers 2>/dev/null | wc -l
printf 'threads '
ps -eLf --no-headers 2>/dev/null | wc -l
printf '__NOCTERM_NET2__\n'
cat /proc/net/dev 2>/dev/null || true
"#;

#[tauri::command]
fn collect_server_metrics(app: AppHandle, connection_id: String) -> Result<ServerMetrics, String> {
    let command_id = format!("monitor-{}-{}", now_millis(), std::process::id());
    let (mut cmd, secret_dir) =
        build_ssh_process_command_with_timeout(&app, &command_id, &connection_id, 3)?;
    cmd.arg(MONITOR_COLLECT_SCRIPT);

    let output = cmd
        .output()
        .map_err(|err| format!("采集服务器指标失败: {err}"));
    if let Some(dir) = secret_dir {
        let _ = fs::remove_dir_all(dir);
    }

    let output = output?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(sftp_command_failure(
            "采集服务器指标",
            output.status.code(),
            stderr,
        ));
    }

    let collected_at = now_millis();
    let raw = String::from_utf8_lossy(&output.stdout).to_string();
    parse_server_metrics_snapshot(connection_id, collected_at, &raw)
}

fn validate_file_name(name: &str) -> Result<(), String> {
    if name.trim().is_empty() {
        return Err("名称不能为空".to_string());
    }
    if name.contains('/') || name.contains('\\') || name.contains('\n') || name.contains('\r') {
        return Err("名称不能包含路径分隔符或换行符".to_string());
    }
    Ok(())
}

fn local_total_size(path: &Path) -> u64 {
    let Ok(metadata) = fs::metadata(path) else {
        return 0;
    };
    if metadata.is_file() {
        return metadata.len();
    }
    if !metadata.is_dir() {
        return 0;
    }
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    entries
        .filter_map(Result::ok)
        .map(|entry| local_total_size(&entry.path()))
        .sum()
}

fn register_transfer_cancel(
    transfers: &State<FileTransferState>,
    task_id: &str,
) -> Result<Arc<AtomicBool>, String> {
    let flag = Arc::new(AtomicBool::new(false));
    let mut flags = transfers
        .cancel_flags
        .lock()
        .map_err(|_| "传输状态锁已损坏".to_string())?;
    flags.insert(task_id.to_string(), flag.clone());
    Ok(flag)
}

fn unregister_transfer_cancel(
    cancel_flags: &Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
    task_id: &str,
) {
    if let Ok(mut flags) = cancel_flags.lock() {
        flags.remove(task_id);
    }
}

fn emit_transfer_progress(app: &AppHandle, progress: FileTransferProgress) {
    let _ = app.emit("sftp-transfer-progress", progress);
}

#[tauri::command]
fn local_path_exists(path: String) -> bool {
    PathBuf::from(path).exists()
}

#[tauri::command]
fn remote_path_exists(
    app: AppHandle,
    connection_id: String,
    remote_path: String,
) -> Result<bool, String> {
    if remote_path.contains('\n') || remote_path.contains('\r') {
        return Err(sftp_error(
            SftpErrorCode::InvalidPath,
            "远程路径不能包含换行符",
        ));
    }
    let command_id = format!("sftp-exists-{}-{}", now_millis(), std::process::id());
    let (mut cmd, secret_dir) = build_ssh_process_command(&app, &command_id, &connection_id)?;
    cmd.arg(format!("test -e {}", shell_quote(&remote_path)));
    let output = cmd
        .output()
        .map_err(|err| format!("检查远程路径失败: {err}"));
    if let Some(dir) = secret_dir {
        let _ = fs::remove_dir_all(dir);
    }
    let output = output?;
    Ok(output.status.success())
}

fn estimate_remote_size(app: &AppHandle, connection_id: &str, remote_path: &str) -> Option<u64> {
    let command_id = format!("sftp-size-{}-{}", now_millis(), std::process::id());
    let (mut cmd, secret_dir) = build_ssh_process_command(app, &command_id, connection_id).ok()?;
    cmd.arg(format!(
        "du -sk -- {} 2>/dev/null | awk '{{print $1 * 1024}}'",
        shell_quote(remote_path)
    ));
    let output = cmd.output().ok();
    if let Some(dir) = secret_dir {
        let _ = fs::remove_dir_all(dir);
    }
    let output = output?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8_lossy(&output.stdout)
        .trim()
        .parse::<u64>()
        .ok()
        .filter(|value| *value > 0)
}

#[tauri::command]
fn create_local_dir(parent: String, name: String) -> Result<(), String> {
    validate_file_name(&name)?;
    let target = PathBuf::from(parent).join(name);
    fs::create_dir(&target).map_err(|err| format!("创建本地目录失败: {err}"))
}

#[tauri::command]
fn create_remote_dir(
    app: AppHandle,
    connection_id: String,
    parent: String,
    name: String,
) -> Result<(), String> {
    validate_file_name(&name)?;
    let target = join_remote_path(&parent, &name);
    let command_id = format!("sftp-mkdir-{}-{}", now_millis(), std::process::id());
    let (mut cmd, secret_dir) = build_ssh_process_command(&app, &command_id, &connection_id)?;
    cmd.arg(format!("mkdir -- {}", shell_quote(&target)));
    let output = cmd
        .output()
        .map_err(|err| format!("创建远程目录失败: {err}"));
    if let Some(dir) = secret_dir {
        let _ = fs::remove_dir_all(dir);
    }
    let output = output?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(sftp_command_failure(
        "创建远程目录",
        output.status.code(),
        stderr,
    ))
}

#[tauri::command]
fn rename_local_path(path: String, new_name: String) -> Result<(), String> {
    validate_file_name(&new_name)?;
    let source = PathBuf::from(path);
    let parent = source
        .parent()
        .ok_or_else(|| "无法定位本地父目录".to_string())?;
    let target = parent.join(new_name);
    fs::rename(&source, &target).map_err(|err| format!("重命名本地路径失败: {err}"))
}

#[tauri::command]
fn rename_remote_path(
    app: AppHandle,
    connection_id: String,
    remote_path: String,
    new_name: String,
) -> Result<(), String> {
    validate_file_name(&new_name)?;
    if remote_path.trim().is_empty() || remote_path == "/" {
        return Err(sftp_error(
            SftpErrorCode::InvalidPath,
            "不能重命名远程根目录",
        ));
    }
    let parent = parent_remote_path(&remote_path)
        .ok_or_else(|| sftp_error(SftpErrorCode::InvalidPath, "无法定位远程父目录"))?;
    let target = join_remote_path(&parent, &new_name);
    let command_id = format!("sftp-rename-{}-{}", now_millis(), std::process::id());
    let (mut cmd, secret_dir) = build_ssh_process_command(&app, &command_id, &connection_id)?;
    cmd.arg(format!(
        "mv -- {} {}",
        shell_quote(&remote_path),
        shell_quote(&target)
    ));
    let output = cmd
        .output()
        .map_err(|err| format!("重命名远程路径失败: {err}"));
    if let Some(dir) = secret_dir {
        let _ = fs::remove_dir_all(dir);
    }
    let output = output?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(sftp_command_failure(
        "重命名远程路径",
        output.status.code(),
        stderr,
    ))
}

#[tauri::command]
fn cancel_file_transfer(
    task_id: String,
    transfers: State<FileTransferState>,
) -> Result<(), String> {
    let flags = transfers
        .cancel_flags
        .lock()
        .map_err(|_| "传输状态锁已损坏".to_string())?;
    if let Some(flag) = flags.get(&task_id) {
        flag.store(true, Ordering::SeqCst);
    }
    Ok(())
}

#[tauri::command]
fn upload_local_to_remote(
    app: AppHandle,
    transfers: State<FileTransferState>,
    connection_id: String,
    local_path: String,
    remote_dir: String,
) -> Result<FileTransferStartResponse, String> {
    let local_path = PathBuf::from(local_path);
    if !local_path.exists() {
        return Err("本地文件不存在".to_string());
    }
    let is_dir = local_path.is_dir();
    let total = if is_dir {
        local_total_size(&local_path)
    } else {
        local_path
            .metadata()
            .map_err(|err| format!("读取本地文件信息失败: {err}"))?
            .len()
    };
    let name = local_path
        .file_name()
        .and_then(OsStr::to_str)
        .map(str::to_string)
        .ok_or_else(|| "无法识别本地文件名".to_string())?;
    let task_id = format!("upload-{}-{}", now_millis(), std::process::id());
    let remote_temp_path = remote_upload_temp_path(&remote_dir, &name, &task_id, is_dir);
    let remote_receive_script = remote_upload_receive_command(&remote_temp_path, is_dir);
    let remote_commit_script =
        remote_upload_commit_command(&remote_temp_path, &remote_dir, &name, is_dir);
    let remote_cleanup_script = remote_cleanup_command(&remote_temp_path);
    let (mut cmd, secret_dir) = build_ssh_process_command(&app, &task_id, &connection_id)?;
    cmd.arg(remote_receive_script);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|err| normalize_sftp_error(format!("启动上传任务失败: {err}")))?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "打开上传输入流失败".to_string())?;
    let cancel_flag = register_transfer_cancel(&transfers, &task_id)?;
    let task_app = app.clone();
    let task_id_for_thread = task_id.clone();
    let connection_id_for_thread = connection_id.clone();
    let cancel_flags = transfers.cancel_flags.clone();
    thread::spawn(move || {
        let mut transferred = 0_u64;
        let mut tar_child = None;
        let cleanup_remote_temp = || {
            let _ = run_remote_command(
                &task_app,
                &connection_id_for_thread,
                &format!("{}-cleanup", task_id_for_thread),
                &remote_cleanup_script,
            );
        };
        let mut reader: Box<dyn Read + Send> = if is_dir {
            let parent = local_path
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(|| PathBuf::from("."));
            let entry_name = match local_path.file_name().and_then(OsStr::to_str) {
                Some(value) => value.to_string(),
                None => {
                    emit_transfer_progress(
                        &task_app,
                        FileTransferProgress {
                            task_id: task_id_for_thread.clone(),
                            direction: "upload".to_string(),
                            file_name: name.clone(),
                            transferred: 0,
                            total,
                            status: "error".to_string(),
                            error: Some("无法识别本地目录名".to_string()),
                        },
                    );
                    unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                    return;
                }
            };
            let mut tar = match Command::new("tar")
                .env("COPYFILE_DISABLE", "1")
                .args([
                    "-C",
                    parent.to_string_lossy().as_ref(),
                    "--exclude",
                    ".DS_Store",
                    "--exclude",
                    "*/.DS_Store",
                    "--exclude",
                    "._*",
                    "--exclude",
                    "*/._*",
                    "--exclude",
                    "__MACOSX",
                    "--exclude",
                    "*/__MACOSX",
                    "-cf",
                    "-",
                    "--",
                    &entry_name,
                ])
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
            {
                Ok(child) => child,
                Err(err) => {
                    emit_transfer_progress(
                        &task_app,
                        FileTransferProgress {
                            task_id: task_id_for_thread.clone(),
                            direction: "upload".to_string(),
                            file_name: name.clone(),
                            transferred: 0,
                            total,
                            status: "error".to_string(),
                            error: Some(format!("启动目录打包失败: {err}")),
                        },
                    );
                    unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                    return;
                }
            };
            let stdout = match tar.stdout.take() {
                Some(stdout) => Box::new(stdout),
                None => {
                    emit_transfer_progress(
                        &task_app,
                        FileTransferProgress {
                            task_id: task_id_for_thread.clone(),
                            direction: "upload".to_string(),
                            file_name: name.clone(),
                            transferred: 0,
                            total,
                            status: "error".to_string(),
                            error: Some("打开目录打包输出流失败".to_string()),
                        },
                    );
                    unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                    return;
                }
            };
            tar_child = Some(tar);
            stdout
        } else {
            match fs::File::open(&local_path) {
                Ok(file) => Box::new(file),
                Err(err) => {
                    emit_transfer_progress(
                        &task_app,
                        FileTransferProgress {
                            task_id: task_id_for_thread.clone(),
                            direction: "upload".to_string(),
                            file_name: name.clone(),
                            transferred: 0,
                            total,
                            status: "error".to_string(),
                            error: Some(format!("打开本地文件失败: {err}")),
                        },
                    );
                    unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                    return;
                }
            }
        };
        let mut buffer = [0_u8; 64 * 1024];
        loop {
            if cancel_flag.load(Ordering::SeqCst) {
                let _ = child.kill();
                if let Some(tar) = tar_child.as_mut() {
                    let _ = tar.kill();
                }
                cleanup_remote_temp();
                emit_transfer_progress(
                    &task_app,
                    FileTransferProgress {
                        task_id: task_id_for_thread.clone(),
                        direction: "upload".to_string(),
                        file_name: name.clone(),
                        transferred,
                        total,
                        status: "cancelled".to_string(),
                        error: Some("上传已取消".to_string()),
                    },
                );
                unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                return;
            }
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(n) => {
                    if let Err(err) = stdin.write_all(&buffer[..n]) {
                        cleanup_remote_temp();
                        emit_transfer_progress(
                            &task_app,
                            FileTransferProgress {
                                task_id: task_id_for_thread.clone(),
                                direction: "upload".to_string(),
                                file_name: name.clone(),
                                transferred,
                                total,
                                status: "error".to_string(),
                                error: Some(normalize_sftp_error(format!("写入远程失败: {err}"))),
                            },
                        );
                        unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                        return;
                    }
                    transferred += n as u64;
                    emit_transfer_progress(
                        &task_app,
                        FileTransferProgress {
                            task_id: task_id_for_thread.clone(),
                            direction: "upload".to_string(),
                            file_name: name.clone(),
                            transferred,
                            total,
                            status: "running".to_string(),
                            error: None,
                        },
                    );
                }
                Err(err) => {
                    cleanup_remote_temp();
                    emit_transfer_progress(
                        &task_app,
                        FileTransferProgress {
                            task_id: task_id_for_thread.clone(),
                            direction: "upload".to_string(),
                            file_name: name.clone(),
                            transferred,
                            total,
                            status: "error".to_string(),
                            error: Some(format!("读取本地文件失败: {err}")),
                        },
                    );
                    unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                    return;
                }
            }
        }
        drop(stdin);
        if let Some(tar) = tar_child {
            match tar.wait_with_output() {
                Ok(output) if output.status.success() => {}
                Ok(output) => {
                    cleanup_remote_temp();
                    emit_transfer_progress(
                        &task_app,
                        FileTransferProgress {
                            task_id: task_id_for_thread.clone(),
                            direction: "upload".to_string(),
                            file_name: name.clone(),
                            transferred,
                            total,
                            status: "error".to_string(),
                            error: Some(String::from_utf8_lossy(&output.stderr).trim().to_string()),
                        },
                    );
                    unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                    return;
                }
                Err(err) => {
                    cleanup_remote_temp();
                    emit_transfer_progress(
                        &task_app,
                        FileTransferProgress {
                            task_id: task_id_for_thread.clone(),
                            direction: "upload".to_string(),
                            file_name: name.clone(),
                            transferred,
                            total,
                            status: "error".to_string(),
                            error: Some(format!("等待目录打包失败: {err}")),
                        },
                    );
                    unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                    return;
                }
            }
        }
        match child.wait_with_output() {
            Ok(output) if output.status.success() => {
                if cancel_flag.load(Ordering::SeqCst) {
                    cleanup_remote_temp();
                    emit_transfer_progress(
                        &task_app,
                        FileTransferProgress {
                            task_id: task_id_for_thread.clone(),
                            direction: "upload".to_string(),
                            file_name: name.clone(),
                            transferred,
                            total,
                            status: "cancelled".to_string(),
                            error: Some("上传已取消".to_string()),
                        },
                    );
                } else {
                    match run_remote_command(
                        &task_app,
                        &connection_id_for_thread,
                        &format!("{}-commit", task_id_for_thread),
                        &remote_commit_script,
                    ) {
                        Ok(()) => emit_transfer_progress(
                            &task_app,
                            FileTransferProgress {
                                task_id: task_id_for_thread.clone(),
                                direction: "upload".to_string(),
                                file_name: name.clone(),
                                transferred: total,
                                total,
                                status: "completed".to_string(),
                                error: None,
                            },
                        ),
                        Err(err) => {
                            cleanup_remote_temp();
                            emit_transfer_progress(
                                &task_app,
                                FileTransferProgress {
                                    task_id: task_id_for_thread.clone(),
                                    direction: "upload".to_string(),
                                    file_name: name.clone(),
                                    transferred,
                                    total,
                                    status: "error".to_string(),
                                    error: Some(err),
                                },
                            );
                        }
                    }
                }
            }
            Ok(output) => {
                cleanup_remote_temp();
                emit_transfer_progress(
                    &task_app,
                    FileTransferProgress {
                        task_id: task_id_for_thread.clone(),
                        direction: "upload".to_string(),
                        file_name: name.clone(),
                        transferred,
                        total,
                        status: "error".to_string(),
                        error: Some(normalize_sftp_error(
                            String::from_utf8_lossy(&output.stderr).trim(),
                        )),
                    },
                );
            }
            Err(err) => {
                cleanup_remote_temp();
                emit_transfer_progress(
                    &task_app,
                    FileTransferProgress {
                        task_id: task_id_for_thread.clone(),
                        direction: "upload".to_string(),
                        file_name: name.clone(),
                        transferred,
                        total,
                        status: "error".to_string(),
                        error: Some(normalize_sftp_error(format!("等待上传任务失败: {err}"))),
                    },
                );
            }
        }
        if let Some(dir) = secret_dir {
            let _ = fs::remove_dir_all(dir);
        }
        unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
    });

    Ok(FileTransferStartResponse { task_id })
}

#[tauri::command]
fn download_remote_to_local(
    app: AppHandle,
    transfers: State<FileTransferState>,
    connection_id: String,
    remote_path: String,
    local_dir: String,
    total: Option<u64>,
    is_dir: Option<bool>,
) -> Result<FileTransferStartResponse, String> {
    let local_dir = PathBuf::from(local_dir);
    if !local_dir.is_dir() {
        return Err("本地目标不是目录".to_string());
    }
    let is_dir = is_dir.unwrap_or(false);
    let name = remote_path
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "无法识别远程文件名".to_string())?
        .to_string();
    let mut total = total.unwrap_or_default();
    if is_dir && total == 0 {
        total = estimate_remote_size(&app, &connection_id, &remote_path).unwrap_or_default();
    }
    let task_id = format!("download-{}-{}", now_millis(), std::process::id());
    let (mut cmd, secret_dir) = build_ssh_process_command(&app, &task_id, &connection_id)?;
    if is_dir {
        let parent = parent_remote_path(&remote_path).unwrap_or_else(|| "/".to_string());
        cmd.arg(format!(
            "tar -C {} -cf - -- {}",
            shell_quote(&parent),
            shell_quote(&name)
        ));
    } else {
        cmd.arg(format!("cat -- {}", shell_quote(&remote_path)));
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|err| normalize_sftp_error(format!("启动下载任务失败: {err}")))?;
    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| "打开下载输出流失败".to_string())?;
    let cancel_flag = register_transfer_cancel(&transfers, &task_id)?;
    let task_app = app.clone();
    let task_id_for_thread = task_id.clone();
    let cancel_flags = transfers.cancel_flags.clone();
    thread::spawn(move || {
        let mut transferred = 0_u64;
        let mut tar_child = None;
        let target_path = local_dir.join(&name);
        let temp_path = local_dir.join(transfer_temp_name(
            &name,
            &task_id_for_thread,
            if is_dir { "partial" } else { "part" },
        ));
        let mut writer: Box<dyn Write + Send> = if is_dir {
            remove_path_if_exists(&temp_path);
            if let Err(err) = fs::create_dir(&temp_path) {
                emit_transfer_progress(
                    &task_app,
                    FileTransferProgress {
                        task_id: task_id_for_thread.clone(),
                        direction: "download".to_string(),
                        file_name: name.clone(),
                        transferred: 0,
                        total,
                        status: "error".to_string(),
                        error: Some(format!("创建本地临时目录失败: {err}")),
                    },
                );
                unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                return;
            }
            let mut tar = match Command::new("tar")
                .args(["-xpf", "-", "-C", temp_path.to_string_lossy().as_ref()])
                .stdin(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
            {
                Ok(child) => child,
                Err(err) => {
                    emit_transfer_progress(
                        &task_app,
                        FileTransferProgress {
                            task_id: task_id_for_thread.clone(),
                            direction: "download".to_string(),
                            file_name: name.clone(),
                            transferred: 0,
                            total,
                            status: "error".to_string(),
                            error: Some(format!("启动目录解包失败: {err}")),
                        },
                    );
                    remove_path_if_exists(&temp_path);
                    unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                    return;
                }
            };
            let stdin = match tar.stdin.take() {
                Some(stdin) => Box::new(stdin),
                None => {
                    emit_transfer_progress(
                        &task_app,
                        FileTransferProgress {
                            task_id: task_id_for_thread.clone(),
                            direction: "download".to_string(),
                            file_name: name.clone(),
                            transferred: 0,
                            total,
                            status: "error".to_string(),
                            error: Some("打开目录解包输入流失败".to_string()),
                        },
                    );
                    remove_path_if_exists(&temp_path);
                    unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                    return;
                }
            };
            tar_child = Some(tar);
            stdin
        } else {
            remove_path_if_exists(&temp_path);
            match fs::File::create(&temp_path) {
                Ok(file) => Box::new(file),
                Err(err) => {
                    emit_transfer_progress(
                        &task_app,
                        FileTransferProgress {
                            task_id: task_id_for_thread.clone(),
                            direction: "download".to_string(),
                            file_name: name.clone(),
                            transferred: 0,
                            total,
                            status: "error".to_string(),
                            error: Some(format!("创建本地临时文件失败: {err}")),
                        },
                    );
                    unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                    return;
                }
            }
        };
        let mut buffer = [0_u8; 64 * 1024];
        loop {
            if cancel_flag.load(Ordering::SeqCst) {
                let _ = child.kill();
                if let Some(tar) = tar_child.as_mut() {
                    let _ = tar.kill();
                }
                remove_path_if_exists(&temp_path);
                emit_transfer_progress(
                    &task_app,
                    FileTransferProgress {
                        task_id: task_id_for_thread.clone(),
                        direction: "download".to_string(),
                        file_name: name.clone(),
                        transferred,
                        total,
                        status: "cancelled".to_string(),
                        error: Some("下载已取消".to_string()),
                    },
                );
                unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                return;
            }
            match stdout.read(&mut buffer) {
                Ok(0) => break,
                Ok(n) => {
                    if let Err(err) = writer.write_all(&buffer[..n]) {
                        emit_transfer_progress(
                            &task_app,
                            FileTransferProgress {
                                task_id: task_id_for_thread.clone(),
                                direction: "download".to_string(),
                                file_name: name.clone(),
                                transferred,
                                total,
                                status: "error".to_string(),
                                error: Some(format!("写入本地文件失败: {err}")),
                            },
                        );
                        remove_path_if_exists(&temp_path);
                        unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                        return;
                    }
                    transferred += n as u64;
                    emit_transfer_progress(
                        &task_app,
                        FileTransferProgress {
                            task_id: task_id_for_thread.clone(),
                            direction: "download".to_string(),
                            file_name: name.clone(),
                            transferred,
                            total,
                            status: "running".to_string(),
                            error: None,
                        },
                    );
                }
                Err(err) => {
                    emit_transfer_progress(
                        &task_app,
                        FileTransferProgress {
                            task_id: task_id_for_thread.clone(),
                            direction: "download".to_string(),
                            file_name: name.clone(),
                            transferred,
                            total,
                            status: "error".to_string(),
                            error: Some(normalize_sftp_error(format!("读取远程文件失败: {err}"))),
                        },
                    );
                    remove_path_if_exists(&temp_path);
                    unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                    return;
                }
            }
        }
        drop(writer);
        if let Some(tar) = tar_child {
            match tar.wait_with_output() {
                Ok(output) if output.status.success() => {}
                Ok(output) => {
                    emit_transfer_progress(
                        &task_app,
                        FileTransferProgress {
                            task_id: task_id_for_thread.clone(),
                            direction: "download".to_string(),
                            file_name: name.clone(),
                            transferred,
                            total,
                            status: "error".to_string(),
                            error: Some(normalize_sftp_error(
                                String::from_utf8_lossy(&output.stderr).trim(),
                            )),
                        },
                    );
                    remove_path_if_exists(&temp_path);
                    unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                    return;
                }
                Err(err) => {
                    emit_transfer_progress(
                        &task_app,
                        FileTransferProgress {
                            task_id: task_id_for_thread.clone(),
                            direction: "download".to_string(),
                            file_name: name.clone(),
                            transferred,
                            total,
                            status: "error".to_string(),
                            error: Some(format!("等待目录解包失败: {err}")),
                        },
                    );
                    remove_path_if_exists(&temp_path);
                    unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
                    return;
                }
            }
        }
        match child.wait_with_output() {
            Ok(output) if output.status.success() => {
                let source_path = if is_dir {
                    temp_path.join(&name)
                } else {
                    temp_path.clone()
                };
                match replace_local_path(&source_path, &target_path) {
                    Ok(()) => {
                        if is_dir {
                            remove_path_if_exists(&temp_path);
                        }
                        emit_transfer_progress(
                            &task_app,
                            FileTransferProgress {
                                task_id: task_id_for_thread.clone(),
                                direction: "download".to_string(),
                                file_name: name.clone(),
                                transferred,
                                total,
                                status: "completed".to_string(),
                                error: None,
                            },
                        );
                    }
                    Err(err) => {
                        remove_path_if_exists(&temp_path);
                        emit_transfer_progress(
                            &task_app,
                            FileTransferProgress {
                                task_id: task_id_for_thread.clone(),
                                direction: "download".to_string(),
                                file_name: name.clone(),
                                transferred,
                                total,
                                status: "error".to_string(),
                                error: Some(err),
                            },
                        );
                    }
                }
            }
            Ok(output) => {
                remove_path_if_exists(&temp_path);
                emit_transfer_progress(
                    &task_app,
                    FileTransferProgress {
                        task_id: task_id_for_thread.clone(),
                        direction: "download".to_string(),
                        file_name: name.clone(),
                        transferred,
                        total,
                        status: "error".to_string(),
                        error: Some(normalize_sftp_error(
                            String::from_utf8_lossy(&output.stderr).trim(),
                        )),
                    },
                );
            }
            Err(err) => {
                remove_path_if_exists(&temp_path);
                emit_transfer_progress(
                    &task_app,
                    FileTransferProgress {
                        task_id: task_id_for_thread.clone(),
                        direction: "download".to_string(),
                        file_name: name.clone(),
                        transferred,
                        total,
                        status: "error".to_string(),
                        error: Some(normalize_sftp_error(format!("等待下载任务失败: {err}"))),
                    },
                );
            }
        }
        if let Some(dir) = secret_dir {
            let _ = fs::remove_dir_all(dir);
        }
        unregister_transfer_cancel(&cancel_flags, &task_id_for_thread);
    });

    Ok(FileTransferStartResponse { task_id })
}

#[tauri::command]
fn delete_local_path(path: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    if !path.exists() {
        return Err("本地路径不存在".to_string());
    }
    if path.is_dir() {
        fs::remove_dir_all(&path).map_err(|err| format!("删除本地目录失败: {err}"))
    } else {
        fs::remove_file(&path).map_err(|err| format!("删除本地文件失败: {err}"))
    }
}

#[tauri::command]
fn delete_remote_path(
    app: AppHandle,
    connection_id: String,
    remote_path: String,
) -> Result<(), String> {
    if remote_path.trim().is_empty() || remote_path == "/" {
        return Err(sftp_error(SftpErrorCode::InvalidPath, "不能删除远程根目录"));
    }
    if remote_path.contains('\n') || remote_path.contains('\r') {
        return Err(sftp_error(
            SftpErrorCode::InvalidPath,
            "远程路径不能包含换行符",
        ));
    }

    let command_id = format!("sftp-delete-{}-{}", now_millis(), std::process::id());
    let (mut cmd, secret_dir) = build_ssh_process_command(&app, &command_id, &connection_id)?;
    cmd.arg(format!("rm -rf -- {}", shell_quote(&remote_path)));

    let output = cmd
        .output()
        .map_err(|err| format!("删除远程路径失败: {err}"));
    if let Some(dir) = secret_dir {
        let _ = fs::remove_dir_all(dir);
    }
    let output = output?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(sftp_command_failure(
        "删除远程路径",
        output.status.code(),
        stderr,
    ))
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

fn write_askpass_files(command_id: &str, password: &str) -> Result<(PathBuf, PathBuf), String> {
    let dir = ssh_secret_dir(command_id);
    fs::create_dir_all(&dir).map_err(|err| format!("创建 SSH 临时凭据目录失败: {err}"))?;
    let password_path = dir.join("password");
    let askpass_path = dir.join("askpass.sh");

    fs::write(&password_path, password).map_err(|err| format!("写入 SSH 密码凭据失败: {err}"))?;
    fs::write(
        &askpass_path,
        "#!/bin/sh\ncat \"$NOCTERM_ASKPASS_PASSWORD_FILE\"\n",
    )
    .map_err(|err| format!("写入 SSH askpass 脚本失败: {err}"))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&password_path, fs::Permissions::from_mode(0o600))
            .map_err(|err| format!("设置 SSH 密码凭据权限失败: {err}"))?;
        fs::set_permissions(&askpass_path, fs::Permissions::from_mode(0o700))
            .map_err(|err| format!("设置 SSH askpass 脚本权限失败: {err}"))?;
    }

    Ok((dir, askpass_path))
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

fn encode_sftp_error_detail(detail: &str) -> String {
    let mut encoded = String::new();
    for byte in detail.as_bytes() {
        if byte.is_ascii_alphanumeric()
            || matches!(byte, b'-' | b'_' | b'.' | b'~' | b' ' | b':' | b'/' | b'@')
        {
            encoded.push(*byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

fn sftp_error(code: SftpErrorCode, detail: impl AsRef<str>) -> String {
    format!(
        "__NOCTERM_SFTP_ERROR__\t{}\t{}",
        code.as_str(),
        encode_sftp_error_detail(detail.as_ref())
    )
}

fn classify_sftp_error(detail: &str) -> SftpErrorCode {
    let lower = detail.to_ascii_lowercase();
    if detail.contains("AI 命令执行不能使用交互式密码认证")
        || detail.contains("SFTP 文件浏览暂不支持交互式密码认证")
    {
        return SftpErrorCode::PasswordUnsupported;
    }
    if detail.contains("macOS Keychain 中未找到")
        || detail.contains("本地客户端未绑定私钥")
        || detail.contains("本机私钥文件不存在")
        || detail.contains("凭据")
    {
        return SftpErrorCode::LocalCredentialMissing;
    }
    if lower.contains("permission denied") {
        if lower.contains("publickey")
            || lower.contains("password")
            || lower.contains("keyboard-interactive")
        {
            return SftpErrorCode::AuthFailed;
        }
        return SftpErrorCode::PermissionDenied;
    }
    if lower.contains("host key verification failed")
        || lower.contains("remote host identification has changed")
    {
        return SftpErrorCode::HostKeyFailed;
    }
    if lower.contains("connection timed out")
        || lower.contains("operation timed out")
        || lower.contains("i/o timeout")
    {
        return SftpErrorCode::Timeout;
    }
    if lower.contains("connection refused") {
        return SftpErrorCode::ConnectionRefused;
    }
    if lower.contains("no route to host") || lower.contains("network is unreachable") {
        return SftpErrorCode::HostUnreachable;
    }
    if lower.contains("could not resolve hostname")
        || lower.contains("name or service not known")
        || lower.contains("nodename nor servname provided")
        || lower.contains("temporary failure in name resolution")
    {
        return SftpErrorCode::HostResolveFailed;
    }
    if lower.contains("no such file or directory") || lower.contains("not a directory") {
        return SftpErrorCode::PathMissing;
    }
    if detail.contains("远程路径不能包含换行符")
        || detail.contains("不能删除远程根目录")
        || detail.contains("不能重命名远程根目录")
    {
        return SftpErrorCode::InvalidPath;
    }
    SftpErrorCode::Unknown
}

fn normalize_sftp_error(detail: impl AsRef<str>) -> String {
    let detail = detail.as_ref().trim();
    sftp_error(classify_sftp_error(detail), detail)
}

fn sftp_command_failure(action: &str, code: Option<i32>, stderr: String) -> String {
    if stderr.trim().is_empty() {
        normalize_sftp_error(format!("{action}失败，退出码 {code:?}"))
    } else {
        normalize_sftp_error(stderr)
    }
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

fn ai_model_secret_account(profile_id: &str) -> String {
    format!("ai-model:{profile_id}")
}

fn ai_model_secret_ref(profile_id: &str) -> String {
    format!(
        "keychain://{AI_CREDENTIAL_SERVICE}/{}",
        ai_model_secret_account(profile_id)
    )
}

#[cfg(target_os = "macos")]
fn store_ai_model_secret(profile_id: &str, secret: &str) -> Result<(), String> {
    if secret.is_empty() {
        return Err("API Key 不能为空".to_string());
    }
    let account = ai_model_secret_account(profile_id);
    let output = Command::new("security")
        .args([
            "add-generic-password",
            "-U",
            "-s",
            AI_CREDENTIAL_SERVICE,
            "-a",
            &account,
            "-w",
            secret,
        ])
        .output()
        .map_err(|err| format!("写入 AI 模型 Keychain 失败: {err}"))?;
    if output.status.success() {
        return Ok(());
    }
    Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
}

#[cfg(not(target_os = "macos"))]
fn store_ai_model_secret(_profile_id: &str, _secret: &str) -> Result<(), String> {
    Err("当前平台暂未接入系统凭据存储".to_string())
}

#[cfg(target_os = "macos")]
fn read_ai_model_secret(profile_id: &str) -> Result<String, String> {
    let account = ai_model_secret_account(profile_id);
    let output = Command::new("security")
        .args([
            "find-generic-password",
            "-s",
            AI_CREDENTIAL_SERVICE,
            "-a",
            &account,
            "-w",
        ])
        .output()
        .map_err(|err| format!("读取 AI 模型 Keychain 失败: {err}"))?;
    if output.status.success() {
        let secret = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if secret.is_empty() {
            return Err("API Key 为空，请重新保存".to_string());
        }
        return Ok(secret);
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    if stderr.contains("could not be found") || stderr.contains("specified item could not be found")
    {
        return Err("未找到该模型的 API Key，请在设置中重新填写".to_string());
    }
    Err(stderr.trim().to_string())
}

#[cfg(not(target_os = "macos"))]
fn read_ai_model_secret(_profile_id: &str) -> Result<String, String> {
    Err("当前平台暂未接入系统凭据读取".to_string())
}

#[cfg(target_os = "macos")]
fn delete_ai_model_secret(profile_id: &str) -> Result<(), String> {
    let account = ai_model_secret_account(profile_id);
    let output = Command::new("security")
        .args([
            "delete-generic-password",
            "-s",
            AI_CREDENTIAL_SERVICE,
            "-a",
            &account,
        ])
        .output()
        .map_err(|err| format!("删除 AI 模型 Keychain 失败: {err}"))?;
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
fn delete_ai_model_secret(_profile_id: &str) -> Result<(), String> {
    Ok(())
}

fn validate_ai_model_profile(profile: &AiModelProfile) -> Result<(), String> {
    if profile.profile_id.trim().is_empty() {
        return Err("profileId 不能为空".to_string());
    }
    if profile.display_name.trim().is_empty() {
        return Err("显示名称不能为空".to_string());
    }
    if profile.base_url.trim().is_empty() {
        return Err("Base URL 不能为空".to_string());
    }
    if profile.model_id.trim().is_empty() {
        return Err("Model ID 不能为空".to_string());
    }
    match profile.protocol.as_str() {
        "openai_compatible" | "anthropic" => Ok(()),
        _ => Err("协议仅支持 openai_compatible 或 anthropic".to_string()),
    }
}

#[tauri::command]
fn list_ai_model_profiles(db: State<LocalDbState>) -> Result<Vec<AiModelProfile>, String> {
    db.list_ai_model_profiles()
}

#[tauri::command]
fn upsert_ai_model_profile(
    db: State<LocalDbState>,
    profile: AiModelProfile,
    api_key: Option<String>,
) -> Result<AiModelProfile, String> {
    validate_ai_model_profile(&profile)?;
    let now = chrono_like_now();
    let existing = db.get_ai_model_profile(&profile.profile_id)?;
    let created_at = existing
        .as_ref()
        .map(|p| p.created_at.clone())
        .unwrap_or_else(|| now.clone());

    let mut secret_ref = existing.and_then(|p| p.secret_ref);
    if let Some(key) = api_key {
        let trimmed = key.trim();
        if !trimmed.is_empty() {
            store_ai_model_secret(&profile.profile_id, trimmed)?;
            secret_ref = Some(ai_model_secret_ref(&profile.profile_id));
        }
    }

    let saved = AiModelProfile {
        profile_id: profile.profile_id.trim().to_string(),
        display_name: profile.display_name.trim().to_string(),
        protocol: profile.protocol.trim().to_string(),
        base_url: profile.base_url.trim().trim_end_matches('/').to_string(),
        model_id: profile.model_id.trim().to_string(),
        supports_tools: if profile.supports_tools == 0 { 0 } else { 1 },
        secret_ref: secret_ref.clone(),
        sort_order: profile.sort_order,
        created_at,
        updated_at: now,
        last_tested_at: profile.last_tested_at,
        last_test_status: profile.last_test_status,
        has_api_key: secret_ref.as_ref().map(|r| !r.is_empty()).unwrap_or(false),
    };
    db.upsert_ai_model_profile(&saved)?;
    Ok(saved)
}

#[tauri::command]
fn delete_ai_model_profile(db: State<LocalDbState>, profile_id: String) -> Result<(), String> {
    // 以 DB 为准：记录删成功即业务成功；钥匙串清理失败只告警（最多残留废密钥）
    db.delete_ai_model_profile(&profile_id)?;
    if let Err(err) = delete_ai_model_secret(&profile_id) {
        eprintln!("[nocterm] clear AI model keychain after profile delete: {err}");
    }
    Ok(())
}

/// 读取自定义模型 API Key（仅供 renderer 构造本地后端请求 Header；不落库、不写日志）
#[tauri::command]
fn get_ai_model_api_key(db: State<LocalDbState>, profile_id: String) -> Result<String, String> {
    let profile = db
        .get_ai_model_profile(&profile_id)?
        .ok_or_else(|| "自定义模型不存在".to_string())?;
    if profile.secret_ref.is_none() {
        return Err("该模型尚未配置 API Key".to_string());
    }
    read_ai_model_secret(&profile_id)
}

fn chrono_like_now() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // Unix 秒字符串即可；前端可按需格式化
    format!("{secs}")
}

#[tauri::command]
fn get_device_identity(db: State<LocalDbState>) -> Result<DeviceIdentity, String> {
    db.get_or_create_device_identity()
}

#[tauri::command]
fn list_connection_profiles(db: State<LocalDbState>) -> Result<Vec<ConnectionProfile>, String> {
    db.list_profiles()
}

#[tauri::command]
fn upsert_connection_profile(
    db: State<LocalDbState>,
    profile: ConnectionProfile,
) -> Result<(), String> {
    db.upsert_profile(profile)
}

#[tauri::command]
fn delete_connection_profile(db: State<LocalDbState>, connection_id: String) -> Result<(), String> {
    db.delete_profile(&connection_id)
}

#[tauri::command]
fn list_connection_groups(db: State<LocalDbState>) -> Result<Vec<ConnectionGroup>, String> {
    db.list_groups()
}

#[tauri::command]
fn upsert_connection_group(db: State<LocalDbState>, group: ConnectionGroup) -> Result<(), String> {
    db.upsert_group(group)
}

#[tauri::command]
fn delete_connection_group(db: State<LocalDbState>, group_id: String) -> Result<(), String> {
    db.delete_group(&group_id)
}

#[tauri::command]
fn get_monitor_scope_config(db: State<LocalDbState>) -> Result<MonitorScopeConfig, String> {
    db.get_monitor_scope()
}

#[tauri::command]
fn save_monitor_scope_config(
    db: State<LocalDbState>,
    selected_connection_ids: Vec<String>,
) -> Result<MonitorScopeConfig, String> {
    db.save_monitor_scope(selected_connection_ids)
}

#[tauri::command]
fn list_credential_bindings(db: State<LocalDbState>) -> Result<Vec<CredentialBinding>, String> {
    db.list_bindings()
}

#[tauri::command]
fn upsert_credential_binding(
    db: State<LocalDbState>,
    binding: CredentialBinding,
) -> Result<(), String> {
    db.upsert_binding(binding)
}

#[tauri::command]
fn upsert_credential_secret(
    db: State<LocalDbState>,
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
    db.upsert_binding(binding.clone())?;
    Ok(binding)
}

#[tauri::command]
fn delete_credential_binding(db: State<LocalDbState>, connection_id: String) -> Result<(), String> {
    for credential_kind in ["password", "private_key", "ssh_agent"] {
        let _ = delete_system_secret(&connection_id, credential_kind);
    }
    db.delete_binding(&connection_id)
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

fn local_platform() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(target_os = "linux")]
    {
        "linux"
    }
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    {
        "unknown"
    }
}

fn current_username() -> Option<String> {
    std::env::var("USER")
        .or_else(|_| std::env::var("USERNAME"))
        .ok()
        .filter(|value| !value.is_empty())
}

fn command_stdout(program: &str, args: &[&str]) -> Option<String> {
    let output = Command::new(program).args(args).output().ok()?;
    if !output.status.success() {
        return None;
    }
    let value = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!value.is_empty()).then_some(value)
}

#[cfg(target_os = "linux")]
fn os_release_value(content: &str, key: &str) -> Option<String> {
    content.lines().find_map(|line| {
        let (name, value) = line.split_once('=')?;
        if name != key {
            return None;
        }
        let trimmed = value.trim().trim_matches('"').to_string();
        (!trimmed.is_empty()).then_some(trimmed)
    })
}

fn local_os_version() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        command_stdout("sw_vers", &["-productVersion"])
            .or_else(|| command_stdout("uname", &["-sr"]))
    }
    #[cfg(target_os = "linux")]
    {
        fs::read_to_string("/etc/os-release")
            .ok()
            .and_then(|content| {
                os_release_value(&content, "PRETTY_NAME")
                    .or_else(|| os_release_value(&content, "NAME"))
            })
            .or_else(|| command_stdout("uname", &["-sr"]))
    }
    #[cfg(target_os = "windows")]
    {
        command_stdout("cmd", &["/C", "ver"])
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    {
        command_stdout("uname", &["-sr"])
    }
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

__nocterm_cmd_start() {
  printf '\033]777;NOCTERM;START\007'
}

__nocterm_cmd_end() {
  printf '\033]777;NOCTERM;END;%s\007' "$1"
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
__nocterm_preexec() {{
  __nocterm_cmd_start
}}
__nocterm_precmd() {{
  local __nocterm_status=$?
  __nocterm_cmd_end "$__nocterm_status"
  __nocterm_osc7
}}
if typeset -f add-zsh-hook >/dev/null 2>&1; then
  add-zsh-hook preexec __nocterm_preexec
  add-zsh-hook precmd __nocterm_precmd
else
  preexec_functions+=(__nocterm_preexec)
  precmd_functions+=(__nocterm_precmd)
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
__NOCTERM_COMMAND_ACTIVE=0
__NOCTERM_SUPPRESS_DEBUG=0
__nocterm_debug_trap() {{
  if [ "$__NOCTERM_SUPPRESS_DEBUG" -eq 1 ]; then
    return
  fi
  case "$BASH_COMMAND" in
    __nocterm_*|PROMPT_COMMAND=*|trap\ *) return ;;
  esac
  if [ "$__NOCTERM_COMMAND_ACTIVE" -eq 0 ]; then
    __NOCTERM_COMMAND_ACTIVE=1
    __nocterm_cmd_start
  fi
}}
__nocterm_precmd() {{
  local __nocterm_status=$?
  if [ "$__NOCTERM_COMMAND_ACTIVE" -eq 1 ]; then
    __nocterm_cmd_end "$__nocterm_status"
    __NOCTERM_COMMAND_ACTIVE=0
  fi
  __nocterm_osc7
  __NOCTERM_SUPPRESS_DEBUG=1
}}
__nocterm_prompt_done() {{
  __NOCTERM_SUPPRESS_DEBUG=0
}}
trap '__nocterm_debug_trap' DEBUG
if declare -p PROMPT_COMMAND 2>/dev/null | grep -q '^declare \-[^ ]*a'; then
  PROMPT_COMMAND=(__nocterm_precmd "${{PROMPT_COMMAND[@]}}" __nocterm_prompt_done)
elif [ -n "$PROMPT_COMMAND" ]; then
  PROMPT_COMMAND="__nocterm_precmd; $PROMPT_COMMAND; __nocterm_prompt_done"
else
  PROMPT_COMMAND="__nocterm_precmd; __nocterm_prompt_done"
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

    Ok(LocalTerminalOpenResponse {
        terminal_id,
        platform: local_platform().to_string(),
        shell: shell_name(&shell),
        arch: std::env::consts::ARCH.to_string(),
        os_version: local_os_version(),
        user: current_username(),
    })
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
    #[cfg(not(debug_assertions))]
    let builder = tauri::Builder::default().append_invoke_initialization_script(
        "window.addEventListener('contextmenu', function (event) { event.preventDefault(); }, true);",
    );

    #[cfg(debug_assertions)]
    let builder = tauri::Builder::default();

    builder
        .manage(LocalTerminalState::default())
        .manage(TauriSshTerminalState::default())
        .manage(FileTransferState::default())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            let db = LocalDbState::open(app.handle())?;
            app.manage(db);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            greet,
            get_app_info,
            get_system_info,
            list_local_dir,
            list_remote_dir,
            local_path_exists,
            remote_path_exists,
            create_local_dir,
            create_remote_dir,
            rename_local_path,
            rename_remote_path,
            upload_local_to_remote,
            download_remote_to_local,
            cancel_file_transfer,
            delete_local_path,
            delete_remote_path,
            get_device_identity,
            list_connection_profiles,
            upsert_connection_profile,
            delete_connection_profile,
            list_connection_groups,
            upsert_connection_group,
            delete_connection_group,
            list_ai_model_profiles,
            upsert_ai_model_profile,
            delete_ai_model_profile,
            get_ai_model_api_key,
            get_monitor_scope_config,
            save_monitor_scope_config,
            list_credential_bindings,
            upsert_credential_binding,
            upsert_credential_secret,
            delete_credential_binding,
            collect_server_metrics,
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
