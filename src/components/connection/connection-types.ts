/** 认证方式：1-密码，2-私钥。ssh-agent 在本地凭据类型中表达。 */
export type AuthType = 1 | 2;

/** SSH 认证凭据类型。 */
export type CredentialKind = 'password' | 'private_key' | 'ssh_agent';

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
  updatedAt: number;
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

/** 本机设备身份信息。 */
export interface DeviceIdentity {
  deviceId: string;
  syncMode: 'local_only';
}
