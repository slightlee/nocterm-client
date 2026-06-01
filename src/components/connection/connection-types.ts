/** 认证方式：1-密码，2-私钥 */
export type AuthType = 1 | 2;

/** 连接状态 */
export type ConnectionStatus = 'connected' | 'disconnected' | 'unknown';

/** 服务器连接配置（对应后端 ServerConnectionRespDTO） */
export interface ServerConnection {
  connectionId: string;
  connectionName: string;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  groupName: string;
  remark: string;
  status: ConnectionStatus;
}

/** 创建/更新连接请求体 */
export interface ConnectionSaveDTO {
  connectionId?: string;
  connectionName: string;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  password?: string;
  privateKey?: string;
  groupName: string;
  remark: string;
}

/** 连接分组 */
export interface ConnectionGroup {
  name: string;
  connections: ServerConnection[];
}
