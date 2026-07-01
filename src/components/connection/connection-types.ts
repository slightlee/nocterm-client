/** 认证方式：1-密码，2-私钥。ssh-agent 在本地凭据类型中表达。 */
export type AuthType = 1 | 2;

/** SSH 认证凭据类型。 */
export type CredentialKind = 'password' | 'private_key' | 'ssh_agent';

/** 连接列表图标。 */
export type ConnectionIcon =
  | 'server'
  | 'cloud'
  | 'database'
  | 'terminal'
  | 'web'
  | 'build'
  | 'cache'
  | 'storage';

/** 服务器连接配置 */
export interface ServerConnection {
  connectionId: string;
  connectionName: string;
  host: string;
  port: number;
  username: string;
  groupId: string | null;
  authType: AuthType;
  groupName: string | null;
  remark: string | null;
  /** 0-未连接，1-已连接 */
  status: number;
  credentialSaved: boolean;
  /** 本机同步模式 */
  syncMode?: 'local_only';
  /** 当前执行目标 */
  executionTarget?: 'remote_terminal';
  /** 连接后进入的远程初始路径 */
  remoteInitialPath?: string | null;
  /** 连接列表图标 */
  icon?: ConnectionIcon | null;
  /** 分组内排序权重 */
  sortOrder?: number | null;
  /** 最近一次连接失败信息，仅保留在当前客户端内存状态 */
  lastError?: string | null;
  /** 凭据状态 */
  credentialStatus?: 'missing' | 'backend_saved' | 'metadata_only' | 'bound';
  /** 本机凭据类型 */
  credentialKind?: CredentialKind;
  createdAt: string;
  updatedAt: string;
}

/** 创建/更新连接请求体 */
export interface ConnectionSaveDTO {
  connectionId?: string;
  connectionName: string;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  credentialKind?: CredentialKind;
  executionTarget?: 'remote_terminal';
  remoteInitialPath?: string;
  icon?: ConnectionIcon;
  sortOrder?: number;
  password?: string;
  privateKey?: string;
  privateKeyPath?: string;
  groupId?: string;
  remark: string;
}

/** 连接分组 */
export interface ConnectionGroup {
  groupId: string;
  groupName: string;
  createdAt: string;
  updatedAt: string;
}

/** 创建连接分组请求体 */
export interface ConnectionGroupCreateDTO {
  groupName: string;
}

/** 更新连接分组请求体 */
export interface ConnectionGroupUpdateDTO {
  groupId: string;
  groupName: string;
}

/** 本机连接配置，不保存密码、私钥或 passphrase */
export interface LocalConnectionProfile {
  connectionId: string;
  connectionName: string;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  groupId: string | null;
  remark: string | null;
  syncMode: 'local_only';
  executionTarget: 'remote_terminal';
  remoteInitialPath?: string | null;
  icon?: ConnectionIcon | null;
  sortOrder?: number | null;
  updatedAt: number;
}

/** 私钥连接必须绑定本机私钥；密码连接允许在终端内交互输入。 */
export function isConnectionReady(connection: ServerConnection): boolean {
  const credentialKind =
    connection.credentialKind ?? (connection.authType === 1 ? 'password' : 'private_key');

  if (credentialKind === 'password') return true;
  if (credentialKind === 'ssh_agent') return connection.credentialStatus === 'bound';
  return connection.credentialStatus === 'bound';
}

export function getConnectionReadinessMessage(connection: ServerConnection): string {
  if (isConnectionReady(connection)) return '连接配置已就绪';

  const credentialKind =
    connection.credentialKind ?? (connection.authType === 1 ? 'password' : 'private_key');
  if (credentialKind === 'ssh_agent') return '连接未就绪：请确认 SSH Agent 可用';
  return '连接未就绪：请在编辑中绑定本机私钥';
}

export function getConnectionCredentialNotice(connection: ServerConnection): string {
  const credentialKind =
    connection.credentialKind ?? (connection.authType === 1 ? 'password' : 'private_key');
  if (credentialKind === 'ssh_agent') {
    return '当前连接使用 SSH Agent，请确认本机 Agent 已可用。';
  }
  return '当前连接使用密钥认证，需要绑定本机私钥。';
}

/** 本机凭据绑定元数据，真实 secret 后续接入系统 Keychain */
export interface CredentialBinding {
  connectionId: string;
  credentialKind: CredentialKind;
  credentialStatus: 'metadata_only' | 'bound';
  /** private_key 使用本机文件路径；password 使用系统凭据引用；ssh_agent 为空 */
  secretRef: string | null;
  updatedAt: number;
}

export interface ConnectionBackupFile {
  schema: 'nocterm.connection-backup';
  version: 1;
  exportedAt: string;
  groups: ConnectionGroup[];
  profiles: LocalConnectionProfile[];
  credentials: Array<{
    connectionId: string;
    credentialKind: CredentialKind;
    credentialStatus: 'metadata_only' | 'bound';
  }>;
}

export interface ConnectionImportResult {
  groups: number;
  connections: number;
  credentials: number;
}

/** 本机设备身份信息。 */
export interface DeviceIdentity {
  deviceId: string;
  syncMode: 'local_only';
}
