//! Nocterm 本地持久化（SQLite）
//!
//! ## 设计约定
//! - 唯一数据源：`{app_data}/local-store/nocterm.db`（不以 JSON 文件为内部存储）
//! - 表名 / 列名：`snake_case`
//! - 业务主键字段保留语义名（如 `connection_id`），不用无含义的 `id` 替代
//! - 密钥本体不落库，仅存 `secret_ref` 指向系统钥匙串
//! - schema 版本记在 `schema_meta`（正式环境迭代再补升级脚本）
//!
//! ## 开发约定
//! - 开发阶段表结构以本文件 CREATE 为准；改表后本地直接删 `nocterm.db` 重建即可
//! - 未做复杂 ALTER 兼容，避免开发期冗余迁移代码
//!
//! ## 表一览
//! | 表名 | 用途 |
//! |------|------|
//! | `schema_meta` | 库版本等元数据 |
//! | `connection_group` | SSH 连接分组 |
//! | `connection_profile` | SSH 连接配置（非密钥） |
//! | `credential_binding` | 凭据绑定元数据 |
//! | `device_identity` | 本机设备标识（单例） |
//! | `monitor_scope_item` | 监控范围中的连接 |
//! | `ai_model_profile` | 用户自定义 AI 模型配置（无 Key 明文） |

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

/// 当前 schema 版本（开发期整库重建；正式迭代再引入升级脚本）
const SCHEMA_VERSION: i32 = 2;

/// schema 版本键（schema_meta.meta_key）
const META_SCHEMA_VERSION: &str = "schema_version";

// ---------------------------------------------------------------------------
// 与前端 IPC 对齐的数据结构（serde camelCase）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionProfile {
    pub connection_id: String,
    pub connection_name: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_type: u8,
    pub group_id: Option<String>,
    pub remark: Option<String>,
    pub sync_mode: String,
    pub execution_target: String,
    #[serde(default)]
    pub remote_initial_path: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub sort_order: Option<f64>,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionGroup {
    pub group_id: String,
    pub group_name: String,
    pub created_at: String,
    pub updated_at: String,
    /// 分组列表排序权重（越小越靠前）；缺省时由查询侧回退
    #[serde(default)]
    pub sort_order: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialBinding {
    pub connection_id: String,
    pub credential_kind: String,
    pub credential_status: String,
    pub secret_ref: Option<String>,
    pub updated_at: u64,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceIdentity {
    pub device_id: String,
    pub sync_mode: String,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorScopeConfig {
    pub selected_connection_ids: Vec<String>,
    pub updated_at: u64,
}

/// 用户自定义 AI 模型配置（API Key 仅在 Keychain，库内存 secret_ref）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiModelProfile {
    pub profile_id: String,
    pub display_name: String,
    /// openai_compatible | anthropic
    pub protocol: String,
    pub base_url: String,
    pub model_id: String,
    /// 0/1
    pub supports_tools: i32,
    pub secret_ref: Option<String>,
    pub sort_order: Option<f64>,
    pub created_at: String,
    pub updated_at: String,
    pub last_tested_at: Option<String>,
    pub last_test_status: Option<String>,
    /// 是否已绑定 Key（前端展示用，非库字段时可推导）
    #[serde(default)]
    pub has_api_key: bool,
}

// ---------------------------------------------------------------------------
// DB 状态（Tauri State）
// ---------------------------------------------------------------------------

pub struct LocalDbState {
    conn: Mutex<Connection>,
}

impl LocalDbState {
    /// 打开（或创建）本地库，并确保 schema 就绪
    pub fn open(app: &AppHandle) -> Result<Self, String> {
        let store_dir = local_store_dir(app)?;
        let db_path = store_dir.join("nocterm.db");
        let conn = Connection::open(&db_path).map_err(|err| format!("打开本地数据库失败: {err}"))?;

        // 合理超时，避免偶发锁等待无限挂起
        conn.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(|err| format!("设置数据库 busy_timeout 失败: {err}"))?;
        conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;")
            .map_err(|err| format!("初始化数据库 PRAGMA 失败: {err}"))?;

        let state = Self {
            conn: Mutex::new(conn),
        };
        state.init_schema()?;
        Ok(state)
    }

    fn with_conn<T>(&self, f: impl FnOnce(&Connection) -> Result<T, String>) -> Result<T, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "本地数据库锁已损坏".to_string())?;
        f(&conn)
    }

    // -----------------------------------------------------------------------
    // Schema（开发期整库 CREATE；改表后删本地 nocterm.db 即可）
    // -----------------------------------------------------------------------

    fn init_schema(&self) -> Result<(), String> {
        self.with_conn(|conn| {
            conn.execute_batch(
                r#"
                -- ============================================================
                -- schema_meta：库级元数据（版本号、迁移标记等）
                -- ============================================================
                CREATE TABLE IF NOT EXISTS schema_meta (
                    meta_key   TEXT PRIMARY KEY NOT NULL, -- 元数据键
                    meta_value TEXT NOT NULL              -- 元数据值
                );

                -- ============================================================
                -- connection_group：连接分组
                -- ============================================================
                CREATE TABLE IF NOT EXISTS connection_group (
                    group_id   TEXT PRIMARY KEY NOT NULL, -- 分组业务 ID
                    group_name TEXT NOT NULL,             -- 分组显示名
                    created_at TEXT NOT NULL,             -- 创建时间（ISO 字符串）
                    updated_at TEXT NOT NULL,             -- 更新时间
                    sort_order REAL                      -- 分组列表排序权重（越小越靠前）
                );

                CREATE INDEX IF NOT EXISTS idx_connection_group_sort_order
                    ON connection_group (sort_order);

                -- ============================================================
                -- connection_profile：SSH 连接配置（不含密钥明文）
                -- ============================================================
                CREATE TABLE IF NOT EXISTS connection_profile (
                    connection_id       TEXT PRIMARY KEY NOT NULL, -- 连接业务 ID
                    connection_name     TEXT NOT NULL,             -- 显示名称
                    host                TEXT NOT NULL,             -- 主机 / IP
                    port                INTEGER NOT NULL,          -- 端口
                    username            TEXT NOT NULL,             -- 登录用户
                    auth_type           INTEGER NOT NULL,          -- 认证类型（1 密码 / 2 密钥等）
                    group_id            TEXT,                      -- 所属分组 ID，可空
                    remark              TEXT,                      -- 备注
                    sync_mode           TEXT NOT NULL DEFAULT 'local_only',      -- 同步模式
                    execution_target    TEXT NOT NULL DEFAULT 'remote_terminal', -- 执行目标
                    remote_initial_path TEXT,                      -- 远程初始路径
                    icon                TEXT,                      -- 图标标识
                    sort_order          REAL,                      -- 排序权重
                    updated_at          INTEGER NOT NULL           -- 更新时间 Unix 毫秒
                );

                CREATE INDEX IF NOT EXISTS idx_connection_profile_group_id
                    ON connection_profile (group_id);

                CREATE INDEX IF NOT EXISTS idx_connection_profile_sort_order
                    ON connection_profile (sort_order);

                -- ============================================================
                -- credential_binding：凭据绑定元数据（密钥在系统钥匙串）
                -- ============================================================
                CREATE TABLE IF NOT EXISTS credential_binding (
                    connection_id     TEXT PRIMARY KEY NOT NULL, -- 对应连接 ID（一对一）
                    credential_kind   TEXT NOT NULL,             -- password | private_key | ssh_agent
                    credential_status TEXT NOT NULL,             -- 绑定状态，如 bound
                    secret_ref        TEXT,                      -- 钥匙串引用，非密钥内容
                    updated_at        INTEGER NOT NULL           -- 更新时间 Unix 毫秒
                );

                -- ============================================================
                -- device_identity：本机设备标识（仅允许一行 id = 1）
                -- ============================================================
                CREATE TABLE IF NOT EXISTS device_identity (
                    id        INTEGER PRIMARY KEY NOT NULL CHECK (id = 1), -- 固定单例
                    device_id TEXT NOT NULL,                                -- 设备唯一 ID
                    sync_mode TEXT NOT NULL DEFAULT 'local_only'            -- 同步模式
                );

                -- ============================================================
                -- monitor_scope_item：监控范围内的连接
                -- ============================================================
                CREATE TABLE IF NOT EXISTS monitor_scope_item (
                    connection_id TEXT PRIMARY KEY NOT NULL, -- 纳入监控的连接 ID
                    sort_order    INTEGER NOT NULL DEFAULT 0, -- 展示顺序
                    updated_at    INTEGER NOT NULL            -- 写入时间 Unix 毫秒
                );

                -- ============================================================
                -- ai_model_profile：用户自定义模型（不含 API Key 明文）
                -- ============================================================
                CREATE TABLE IF NOT EXISTS ai_model_profile (
                    profile_id        TEXT PRIMARY KEY NOT NULL,
                    display_name      TEXT NOT NULL,
                    protocol          TEXT NOT NULL,
                    base_url          TEXT NOT NULL,
                    model_id          TEXT NOT NULL,
                    supports_tools    INTEGER NOT NULL DEFAULT 1,
                    secret_ref        TEXT,
                    sort_order        REAL,
                    created_at        TEXT NOT NULL,
                    updated_at        TEXT NOT NULL,
                    last_tested_at    TEXT,
                    last_test_status  TEXT
                );

                CREATE INDEX IF NOT EXISTS idx_ai_model_profile_sort_order
                    ON ai_model_profile (sort_order);
                "#,
            )
            .map_err(|err| format!("创建数据库表结构失败: {err}"))?;

            conn.execute(
                r#"
                INSERT INTO schema_meta (meta_key, meta_value) VALUES (?1, ?2)
                ON CONFLICT(meta_key) DO UPDATE SET meta_value = excluded.meta_value
                "#,
                params![META_SCHEMA_VERSION, SCHEMA_VERSION.to_string()],
            )
            .map_err(|err| format!("写入 schema 版本失败: {err}"))?;

            Ok(())
        })
    }

    // -----------------------------------------------------------------------
    // connection_profile
    // -----------------------------------------------------------------------

    pub fn list_profiles(&self) -> Result<Vec<ConnectionProfile>, String> {
        self.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    r#"
                    SELECT connection_id, connection_name, host, port, username, auth_type,
                           group_id, remark, sync_mode, execution_target, remote_initial_path,
                           icon, sort_order, updated_at
                    FROM connection_profile
                    ORDER BY
                        CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END,
                        sort_order ASC,
                        connection_name COLLATE NOCASE ASC
                    "#,
                )
                .map_err(|err| format!("查询连接配置失败: {err}"))?;

            let rows = stmt
                .query_map([], map_profile_row)
                .map_err(|err| format!("读取连接配置失败: {err}"))?;

            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|err| format!("解析连接配置失败: {err}"))
        })
    }

    pub fn get_profile(&self, connection_id: &str) -> Result<Option<ConnectionProfile>, String> {
        self.with_conn(|conn| {
            conn.query_row(
                r#"
                SELECT connection_id, connection_name, host, port, username, auth_type,
                       group_id, remark, sync_mode, execution_target, remote_initial_path,
                       icon, sort_order, updated_at
                FROM connection_profile
                WHERE connection_id = ?1
                "#,
                params![connection_id],
                map_profile_row,
            )
            .optional()
            .map_err(|err| format!("查询连接配置失败: {err}"))
        })
    }

    pub fn upsert_profile(&self, mut profile: ConnectionProfile) -> Result<(), String> {
        profile.updated_at = now_millis();
        self.with_conn(|conn| {
            conn.execute(
                r#"
                INSERT INTO connection_profile (
                    connection_id, connection_name, host, port, username, auth_type,
                    group_id, remark, sync_mode, execution_target, remote_initial_path,
                    icon, sort_order, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
                ON CONFLICT(connection_id) DO UPDATE SET
                    connection_name = excluded.connection_name,
                    host = excluded.host,
                    port = excluded.port,
                    username = excluded.username,
                    auth_type = excluded.auth_type,
                    group_id = excluded.group_id,
                    remark = excluded.remark,
                    sync_mode = excluded.sync_mode,
                    execution_target = excluded.execution_target,
                    remote_initial_path = excluded.remote_initial_path,
                    icon = excluded.icon,
                    sort_order = excluded.sort_order,
                    updated_at = excluded.updated_at
                "#,
                params![
                    profile.connection_id,
                    profile.connection_name,
                    profile.host,
                    profile.port as i64,
                    profile.username,
                    profile.auth_type as i64,
                    profile.group_id,
                    profile.remark,
                    profile.sync_mode,
                    profile.execution_target,
                    profile.remote_initial_path,
                    profile.icon,
                    profile.sort_order,
                    profile.updated_at as i64,
                ],
            )
            .map_err(|err| format!("保存连接配置失败: {err}"))?;
            Ok(())
        })
    }

    pub fn delete_profile(&self, connection_id: &str) -> Result<(), String> {
        self.with_conn(|conn| {
            conn.execute(
                "DELETE FROM connection_profile WHERE connection_id = ?1",
                params![connection_id],
            )
            .map_err(|err| format!("删除连接配置失败: {err}"))?;
            // 同步清理绑定元数据（密钥仍由调用方清钥匙串）
            conn.execute(
                "DELETE FROM credential_binding WHERE connection_id = ?1",
                params![connection_id],
            )
            .map_err(|err| format!("删除凭据绑定失败: {err}"))?;
            conn.execute(
                "DELETE FROM monitor_scope_item WHERE connection_id = ?1",
                params![connection_id],
            )
            .map_err(|err| format!("删除监控范围项失败: {err}"))?;
            Ok(())
        })
    }

    // -----------------------------------------------------------------------
    // connection_group
    // -----------------------------------------------------------------------

    pub fn list_groups(&self) -> Result<Vec<ConnectionGroup>, String> {
        self.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    r#"
                    SELECT group_id, group_name, created_at, updated_at, sort_order
                    FROM connection_group
                    ORDER BY
                        CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END,
                        sort_order ASC,
                        group_name COLLATE NOCASE ASC
                    "#,
                )
                .map_err(|err| format!("查询连接分组失败: {err}"))?;

            let rows = stmt
                .query_map([], |row| {
                    Ok(ConnectionGroup {
                        group_id: row.get(0)?,
                        group_name: row.get(1)?,
                        created_at: row.get(2)?,
                        updated_at: row.get(3)?,
                        sort_order: row.get(4)?,
                    })
                })
                .map_err(|err| format!("读取连接分组失败: {err}"))?;

            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|err| format!("解析连接分组失败: {err}"))
        })
    }

    pub fn upsert_group(&self, group: ConnectionGroup) -> Result<(), String> {
        self.with_conn(|conn| {
            // 未显式传入 sort_order 时：更新保留原值，新建取 max+1
            let sort_order = match group.sort_order {
                Some(value) => Some(value),
                None => {
                    let existing: Option<f64> = conn
                        .query_row(
                            "SELECT sort_order FROM connection_group WHERE group_id = ?1",
                            params![group.group_id],
                            |row| row.get(0),
                        )
                        .optional()
                        .map_err(|err| format!("查询分组排序失败: {err}"))?;
                    if existing.is_some() {
                        existing
                    } else {
                        let max: Option<f64> = conn
                            .query_row(
                                "SELECT MAX(sort_order) FROM connection_group",
                                [],
                                |row| row.get(0),
                            )
                            .optional()
                            .map_err(|err| format!("计算分组排序失败: {err}"))?
                            .flatten();
                        Some(max.map(|value| value + 1.0).unwrap_or(0.0))
                    }
                }
            };

            conn.execute(
                r#"
                INSERT INTO connection_group
                    (group_id, group_name, created_at, updated_at, sort_order)
                VALUES (?1, ?2, ?3, ?4, ?5)
                ON CONFLICT(group_id) DO UPDATE SET
                    group_name = excluded.group_name,
                    updated_at = excluded.updated_at,
                    sort_order = COALESCE(excluded.sort_order, connection_group.sort_order)
                "#,
                params![
                    group.group_id,
                    group.group_name,
                    group.created_at,
                    group.updated_at,
                    sort_order,
                ],
            )
            .map_err(|err| format!("保存连接分组失败: {err}"))?;
            Ok(())
        })
    }

    pub fn delete_group(&self, group_id: &str) -> Result<(), String> {
        self.with_conn(|conn| {
            // 分组删除后，连接的 group_id 置空，避免悬空引用
            conn.execute(
                "UPDATE connection_profile SET group_id = NULL WHERE group_id = ?1",
                params![group_id],
            )
            .map_err(|err| format!("解除分组下连接失败: {err}"))?;
            conn.execute(
                "DELETE FROM connection_group WHERE group_id = ?1",
                params![group_id],
            )
            .map_err(|err| format!("删除连接分组失败: {err}"))?;
            Ok(())
        })
    }

    // -----------------------------------------------------------------------
    // credential_binding
    // -----------------------------------------------------------------------

    pub fn list_bindings(&self) -> Result<Vec<CredentialBinding>, String> {
        self.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    r#"
                    SELECT connection_id, credential_kind, credential_status, secret_ref, updated_at
                    FROM credential_binding
                    ORDER BY connection_id ASC
                    "#,
                )
                .map_err(|err| format!("查询凭据绑定失败: {err}"))?;

            let rows = stmt
                .query_map([], map_binding_row)
                .map_err(|err| format!("读取凭据绑定失败: {err}"))?;

            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|err| format!("解析凭据绑定失败: {err}"))
        })
    }

    pub fn get_binding(&self, connection_id: &str) -> Result<Option<CredentialBinding>, String> {
        self.with_conn(|conn| {
            conn.query_row(
                r#"
                SELECT connection_id, credential_kind, credential_status, secret_ref, updated_at
                FROM credential_binding
                WHERE connection_id = ?1
                "#,
                params![connection_id],
                map_binding_row,
            )
            .optional()
            .map_err(|err| format!("查询凭据绑定失败: {err}"))
        })
    }

    pub fn upsert_binding(&self, mut binding: CredentialBinding) -> Result<(), String> {
        binding.updated_at = now_millis();
        self.with_conn(|conn| {
            conn.execute(
                r#"
                INSERT INTO credential_binding (
                    connection_id, credential_kind, credential_status, secret_ref, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5)
                ON CONFLICT(connection_id) DO UPDATE SET
                    credential_kind = excluded.credential_kind,
                    credential_status = excluded.credential_status,
                    secret_ref = excluded.secret_ref,
                    updated_at = excluded.updated_at
                "#,
                params![
                    binding.connection_id,
                    binding.credential_kind,
                    binding.credential_status,
                    binding.secret_ref,
                    binding.updated_at as i64,
                ],
            )
            .map_err(|err| format!("保存凭据绑定失败: {err}"))?;
            Ok(())
        })
    }

    pub fn delete_binding(&self, connection_id: &str) -> Result<(), String> {
        self.with_conn(|conn| {
            conn.execute(
                "DELETE FROM credential_binding WHERE connection_id = ?1",
                params![connection_id],
            )
            .map_err(|err| format!("删除凭据绑定失败: {err}"))?;
            Ok(())
        })
    }

    // -----------------------------------------------------------------------
    // device_identity
    // -----------------------------------------------------------------------

    pub fn get_or_create_device_identity(&self) -> Result<DeviceIdentity, String> {
        self.with_conn(|conn| {
            let existing: Option<DeviceIdentity> = conn
                .query_row(
                    "SELECT device_id, sync_mode FROM device_identity WHERE id = 1",
                    [],
                    |row| {
                        Ok(DeviceIdentity {
                            device_id: row.get(0)?,
                            sync_mode: row.get(1)?,
                        })
                    },
                )
                .optional()
                .map_err(|err| format!("读取设备标识失败: {err}"))?;

            if let Some(identity) = existing {
                if !identity.device_id.is_empty() {
                    return Ok(identity);
                }
            }

            let identity = DeviceIdentity {
                device_id: format!("local-{}-{}", now_millis(), std::process::id()),
                sync_mode: "local_only".to_string(),
            };
            conn.execute(
                r#"
                INSERT INTO device_identity (id, device_id, sync_mode)
                VALUES (1, ?1, ?2)
                ON CONFLICT(id) DO UPDATE SET
                    device_id = excluded.device_id,
                    sync_mode = excluded.sync_mode
                "#,
                params![identity.device_id, identity.sync_mode],
            )
            .map_err(|err| format!("写入设备标识失败: {err}"))?;
            Ok(identity)
        })
    }

    // -----------------------------------------------------------------------
    // monitor_scope
    // -----------------------------------------------------------------------

    pub fn get_monitor_scope(&self) -> Result<MonitorScopeConfig, String> {
        self.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    r#"
                    SELECT connection_id, updated_at
                    FROM monitor_scope_item
                    ORDER BY sort_order ASC, connection_id ASC
                    "#,
                )
                .map_err(|err| format!("查询监控范围失败: {err}"))?;

            let mut selected = Vec::new();
            let mut max_updated: u64 = 0;
            let rows = stmt
                .query_map([], |row| {
                    let connection_id: String = row.get(0)?;
                    let updated_at: i64 = row.get(1)?;
                    Ok((connection_id, updated_at as u64))
                })
                .map_err(|err| format!("读取监控范围失败: {err}"))?;

            for row in rows {
                let (connection_id, updated_at) =
                    row.map_err(|err| format!("解析监控范围失败: {err}"))?;
                max_updated = max_updated.max(updated_at);
                selected.push(connection_id);
            }

            Ok(MonitorScopeConfig {
                selected_connection_ids: selected,
                updated_at: max_updated,
            })
        })
    }

    // -----------------------------------------------------------------------
    // ai_model_profile
    // -----------------------------------------------------------------------

    pub fn list_ai_model_profiles(&self) -> Result<Vec<AiModelProfile>, String> {
        self.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    r#"
                    SELECT profile_id, display_name, protocol, base_url, model_id,
                           supports_tools, secret_ref, sort_order, created_at, updated_at,
                           last_tested_at, last_test_status
                    FROM ai_model_profile
                    ORDER BY (sort_order IS NULL), sort_order ASC, updated_at DESC
                    "#,
                )
                .map_err(|err| format!("查询自定义模型失败: {err}"))?;

            let rows = stmt
                .query_map([], map_ai_model_profile_row)
                .map_err(|err| format!("读取自定义模型失败: {err}"))?;

            let mut list = Vec::new();
            for row in rows {
                let mut profile = row.map_err(|err| format!("解析自定义模型失败: {err}"))?;
                profile.has_api_key = profile
                    .secret_ref
                    .as_ref()
                    .map(|r| !r.is_empty())
                    .unwrap_or(false);
                list.push(profile);
            }
            Ok(list)
        })
    }

    pub fn get_ai_model_profile(&self, profile_id: &str) -> Result<Option<AiModelProfile>, String> {
        self.with_conn(|conn| {
            let result = conn
                .query_row(
                    r#"
                    SELECT profile_id, display_name, protocol, base_url, model_id,
                           supports_tools, secret_ref, sort_order, created_at, updated_at,
                           last_tested_at, last_test_status
                    FROM ai_model_profile
                    WHERE profile_id = ?1
                    "#,
                    params![profile_id],
                    map_ai_model_profile_row,
                )
                .optional()
                .map_err(|err| format!("读取自定义模型失败: {err}"))?;

            Ok(result.map(|mut profile| {
                profile.has_api_key = profile
                    .secret_ref
                    .as_ref()
                    .map(|r| !r.is_empty())
                    .unwrap_or(false);
                profile
            }))
        })
    }

    pub fn upsert_ai_model_profile(&self, profile: &AiModelProfile) -> Result<(), String> {
        self.with_conn(|conn| {
            conn.execute(
                r#"
                INSERT INTO ai_model_profile (
                    profile_id, display_name, protocol, base_url, model_id,
                    supports_tools, secret_ref, sort_order, created_at, updated_at,
                    last_tested_at, last_test_status
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                ON CONFLICT(profile_id) DO UPDATE SET
                    display_name = excluded.display_name,
                    protocol = excluded.protocol,
                    base_url = excluded.base_url,
                    model_id = excluded.model_id,
                    supports_tools = excluded.supports_tools,
                    secret_ref = excluded.secret_ref,
                    sort_order = excluded.sort_order,
                    created_at = excluded.created_at,
                    updated_at = excluded.updated_at,
                    last_tested_at = excluded.last_tested_at,
                    last_test_status = excluded.last_test_status
                "#,
                params![
                    profile.profile_id,
                    profile.display_name,
                    profile.protocol,
                    profile.base_url,
                    profile.model_id,
                    profile.supports_tools,
                    profile.secret_ref,
                    profile.sort_order,
                    profile.created_at,
                    profile.updated_at,
                    profile.last_tested_at,
                    profile.last_test_status,
                ],
            )
            .map_err(|err| format!("保存自定义模型失败: {err}"))?;
            Ok(())
        })
    }

    pub fn delete_ai_model_profile(&self, profile_id: &str) -> Result<(), String> {
        self.with_conn(|conn| {
            conn.execute(
                "DELETE FROM ai_model_profile WHERE profile_id = ?1",
                params![profile_id],
            )
            .map_err(|err| format!("删除自定义模型失败: {err}"))?;
            Ok(())
        })
    }

    pub fn save_monitor_scope(
        &self,
        selected_connection_ids: Vec<String>,
    ) -> Result<MonitorScopeConfig, String> {
        let updated_at = now_millis();
        self.with_conn(|conn| {
            let tx = conn
                .unchecked_transaction()
                .map_err(|err| format!("开启监控范围事务失败: {err}"))?;
            tx.execute("DELETE FROM monitor_scope_item", [])
                .map_err(|err| format!("清空监控范围失败: {err}"))?;
            for (index, connection_id) in selected_connection_ids.iter().enumerate() {
                tx.execute(
                    r#"
                    INSERT INTO monitor_scope_item (connection_id, sort_order, updated_at)
                    VALUES (?1, ?2, ?3)
                    "#,
                    params![connection_id, index as i64, updated_at as i64],
                )
                .map_err(|err| format!("写入监控范围失败: {err}"))?;
            }
            tx.commit()
                .map_err(|err| format!("提交监控范围事务失败: {err}"))?;
            Ok(())
        })?;

        Ok(MonitorScopeConfig {
            selected_connection_ids,
            updated_at,
        })
    }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn local_store_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("获取本地数据目录失败: {err}"))?
        .join("local-store");
    fs::create_dir_all(&dir).map_err(|err| format!("创建本地数据目录失败: {err}"))?;
    Ok(dir)
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn map_ai_model_profile_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<AiModelProfile> {
    Ok(AiModelProfile {
        profile_id: row.get(0)?,
        display_name: row.get(1)?,
        protocol: row.get(2)?,
        base_url: row.get(3)?,
        model_id: row.get(4)?,
        supports_tools: row.get(5)?,
        secret_ref: row.get(6)?,
        sort_order: row.get(7)?,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
        last_tested_at: row.get(10)?,
        last_test_status: row.get(11)?,
        has_api_key: false,
    })
}

fn map_profile_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ConnectionProfile> {
    Ok(ConnectionProfile {
        connection_id: row.get(0)?,
        connection_name: row.get(1)?,
        host: row.get(2)?,
        port: row.get::<_, i64>(3)? as u16,
        username: row.get(4)?,
        auth_type: row.get::<_, i64>(5)? as u8,
        group_id: row.get(6)?,
        remark: row.get(7)?,
        sync_mode: row.get(8)?,
        execution_target: row.get(9)?,
        remote_initial_path: row.get(10)?,
        icon: row.get(11)?,
        sort_order: row.get(12)?,
        updated_at: row.get::<_, i64>(13)? as u64,
    })
}

fn map_binding_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CredentialBinding> {
    Ok(CredentialBinding {
        connection_id: row.get(0)?,
        credential_kind: row.get(1)?,
        credential_status: row.get(2)?,
        secret_ref: row.get(3)?,
        updated_at: row.get::<_, i64>(4)? as u64,
    })
}
