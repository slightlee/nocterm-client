import { get, post } from '../../shared/api/http-client';
import type {
  ConnectionGroup,
  ConnectionGroupCreateDTO,
  ConnectionGroupUpdateDTO,
  ServerConnection,
  ConnectionSaveDTO,
} from './connection-types';

/** 获取全部连接（含实时状态） */
export function fetchConnections(): Promise<ServerConnection[]> {
  return get<ServerConnection[]>('/api/v1/server-connection/list');
}

/** 创建连接 */
export function createConnection(dto: ConnectionSaveDTO): Promise<ServerConnection> {
  return post<ServerConnection>('/api/v1/server-connection/create', dto);
}

/** 更新连接 */
export function updateConnection(dto: ConnectionSaveDTO): Promise<ServerConnection> {
  return post<ServerConnection>('/api/v1/server-connection/update', dto);
}

/** 删除连接 */
export function deleteConnection(connectionId: string): Promise<void> {
  return post<void>(`/api/v1/server-connection/delete?connectionId=${connectionId}`);
}

/** 获取全部连接分组 */
export function fetchConnectionGroups(): Promise<ConnectionGroup[]> {
  return get<ConnectionGroup[]>('/api/v1/server-connection-group/list');
}

/** 创建连接分组 */
export function createConnectionGroup(dto: ConnectionGroupCreateDTO): Promise<ConnectionGroup> {
  return post<ConnectionGroup>('/api/v1/server-connection-group/create', dto);
}

/** 更新连接分组 */
export function updateConnectionGroup(dto: ConnectionGroupUpdateDTO): Promise<ConnectionGroup> {
  return post<ConnectionGroup>('/api/v1/server-connection-group/update', dto);
}

/** 删除连接分组 */
export function deleteConnectionGroup(groupId: string): Promise<void> {
  return post<void>(`/api/v1/server-connection-group/delete?groupId=${groupId}`);
}

/** 建立 SSH 连接 */
export function connectSession(connectionId: string): Promise<void> {
  return post<void>(`/api/v1/server-session/connect?connectionId=${connectionId}`);
}

/** 断开 SSH 连接 */
export function disconnectSession(connectionId: string): Promise<void> {
  return post<void>(`/api/v1/server-session/disconnect?connectionId=${connectionId}`);
}
