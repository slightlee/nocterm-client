import { get, post } from '../../shared/api/http-client';
import type { ServerConnection, ConnectionSaveDTO } from './connection-types';

/** 获取全部连接（含实时状态） */
export function fetchConnections(): Promise<ServerConnection[]> {
  return get<ServerConnection[]>('/api/v1/server-connection/list');
}

/** 创建连接 */
export function createConnection(dto: ConnectionSaveDTO): Promise<string> {
  return post<string>('/api/v1/server-connection/create', dto);
}

/** 更新连接 */
export function updateConnection(dto: ConnectionSaveDTO): Promise<void> {
  return post<void>('/api/v1/server-connection/update', dto);
}

/** 删除连接 */
export function deleteConnection(connectionId: string): Promise<void> {
  return post<void>(`/api/v1/server-connection/delete?connectionId=${connectionId}`);
}

/** 建立 SSH 连接 */
export function connectSession(connectionId: string): Promise<void> {
  return post<void>(`/api/v1/server-session/connect?connectionId=${connectionId}`);
}

/** 断开 SSH 连接 */
export function disconnectSession(connectionId: string): Promise<void> {
  return post<void>(`/api/v1/server-session/disconnect?connectionId=${connectionId}`);
}
