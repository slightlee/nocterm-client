/** 认证方式：1-密码，2-私钥 */
export type AuthType = 1 | 2;

/** 服务器连接配置（对应后端 ServerConnectionRespDTO） */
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
  password?: string;
  privateKey?: string;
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
