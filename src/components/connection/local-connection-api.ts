import { invoke } from '@tauri-apps/api/core';
import type {
  ConnectionGroup,
  ConnectionSaveDTO,
  CredentialBinding,
  CredentialKind,
  LocalConnectionProfile,
  ServerConnection,
} from './connection-types';

const DEFAULT_GROUP_ID = 'default';

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function toLocalProfile(
  connection: ServerConnection | ConnectionSaveDTO | LocalConnectionProfile
): LocalConnectionProfile {
  return {
    connectionId: connection.connectionId ?? '',
    connectionName: connection.connectionName,
    host: connection.host,
    port: connection.port,
    username: connection.username,
    authType: connection.authType,
    groupId: connection.groupId || null,
    remark: connection.remark || null,
    syncMode: 'local_only',
    executionTarget: 'remote_terminal',
    remoteInitialPath: connection.remoteInitialPath?.trim() || null,
    updatedAt: Date.now(),
  };
}

function resolveCredentialKind(dto: ConnectionSaveDTO): CredentialKind {
  if (dto.credentialKind) return dto.credentialKind;
  return dto.authType === 1 ? 'password' : 'private_key';
}

function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path);
}

function nextLocalId(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `${prefix}-${crypto.randomUUID().split('-').join('')}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function toIsoTime(value: number | string | null | undefined): string {
  if (typeof value === 'number') return new Date(value).toISOString();
  if (typeof value === 'string' && value) return value;
  return new Date().toISOString();
}

function toServerConnection(
  profile: LocalConnectionProfile,
  binding: CredentialBinding | undefined,
  groupMap: Map<string, ConnectionGroup>
): ServerConnection {
  const groupId = profile.groupId && groupMap.has(profile.groupId) ? profile.groupId : null;
  const profileCredentialKind = profile.authType === 1 ? 'password' : binding?.credentialKind;
  const passwordBinding =
    profileCredentialKind === 'password' && binding?.credentialKind === 'password'
      ? binding
      : undefined;
  const effectiveBinding =
    profileCredentialKind === 'password'
      ? undefined
      : binding?.credentialKind === 'private_key' &&
          (!binding.secretRef || !isAbsolutePath(binding.secretRef))
        ? undefined
        : binding;
  return {
    connectionId: profile.connectionId,
    connectionName: profile.connectionName,
    host: profile.host,
    port: profile.port,
    username: profile.username,
    groupId,
    groupName: groupId ? (groupMap.get(groupId)?.groupName ?? null) : null,
    authType: profile.authType,
    remark: profile.remark,
    status: 0,
    credentialSaved: false,
    syncMode: 'local_only',
    executionTarget: 'remote_terminal',
    remoteInitialPath: profile.remoteInitialPath ?? null,
    credentialKind: profileCredentialKind,
    credentialStatus:
      profileCredentialKind === 'password'
        ? (passwordBinding?.credentialStatus ?? 'metadata_only')
        : (effectiveBinding?.credentialStatus ?? 'missing'),
    createdAt: toIsoTime(profile.updatedAt),
    updatedAt: toIsoTime(profile.updatedAt),
  };
}

export async function listLocalConnectionProfiles(): Promise<LocalConnectionProfile[]> {
  if (!isTauriRuntime()) return [];
  return invoke<LocalConnectionProfile[]>('list_connection_profiles');
}

export async function upsertLocalConnectionProfile(
  connection: ServerConnection | ConnectionSaveDTO | LocalConnectionProfile
): Promise<void> {
  if (!isTauriRuntime()) return;
  if (!connection.connectionId) return;
  await invoke('upsert_connection_profile', { profile: toLocalProfile(connection) });
}

export async function deleteLocalConnectionProfile(connectionId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('delete_connection_profile', { connectionId });
}

export async function listLocalConnectionGroups(): Promise<ConnectionGroup[]> {
  if (!isTauriRuntime()) return [];
  const groups = await invoke<ConnectionGroup[]>('list_connection_groups');
  if (groups.some((group) => group.groupId === DEFAULT_GROUP_ID)) return groups;

  const now = new Date().toISOString();
  const defaultGroup: ConnectionGroup = {
    groupId: DEFAULT_GROUP_ID,
    groupName: '默认',
    createdAt: now,
    updatedAt: now,
  };
  await upsertLocalConnectionGroup(defaultGroup);
  return [defaultGroup, ...groups];
}

export async function upsertLocalConnectionGroup(group: ConnectionGroup): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('upsert_connection_group', { group });
}

export async function deleteLocalConnectionGroup(groupId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('delete_connection_group', { groupId });
}

export async function listLocalCredentialBindings(): Promise<CredentialBinding[]> {
  if (!isTauriRuntime()) return [];
  return invoke<CredentialBinding[]>('list_credential_bindings');
}

export async function upsertLocalCredentialBinding(
  connectionId: string,
  dto: ConnectionSaveDTO
): Promise<void> {
  if (!isTauriRuntime()) return;
  const credentialKind = resolveCredentialKind(dto);

  if (credentialKind === 'ssh_agent') {
    await invoke('upsert_credential_binding', {
      binding: {
        connectionId,
        credentialKind,
        credentialStatus: 'bound',
        secretRef: null,
        updatedAt: Date.now(),
      } satisfies CredentialBinding,
    });
    return;
  }

  if (credentialKind === 'password') {
    if (dto.password) {
      await invoke<CredentialBinding>('upsert_credential_secret', {
        connectionId,
        credentialKind,
        secret: dto.password,
      });
      return;
    }

    if (dto.connectionId) {
      const bindings = await listLocalCredentialBindings();
      const existing = bindings.find(
        (binding) =>
          binding.connectionId === connectionId &&
          binding.credentialKind === 'password' &&
          binding.credentialStatus === 'bound'
      );
      if (existing) return;
    }

    await invoke('upsert_credential_binding', {
      binding: {
        connectionId,
        credentialKind,
        credentialStatus: 'metadata_only',
        secretRef: null,
        updatedAt: Date.now(),
      } satisfies CredentialBinding,
    });
    return;
  }

  if (credentialKind === 'private_key' && dto.privateKeyPath) {
    if (!isAbsolutePath(dto.privateKeyPath)) {
      throw new Error('请选择本机私钥文件的完整路径');
    }
    await invoke('upsert_credential_binding', {
      binding: {
        connectionId,
        credentialKind,
        credentialStatus: 'bound',
        secretRef: dto.privateKeyPath,
        updatedAt: Date.now(),
      } satisfies CredentialBinding,
    });
    return;
  }

  const secret = dto.privateKey;
  if (!secret) return;

  try {
    await invoke<CredentialBinding>('upsert_credential_secret', {
      connectionId,
      credentialKind,
      secret,
    });
    return;
  } catch (err) {
    console.warn('系统凭据存储不可用，降级为凭据元数据绑定', err);
  }

  const binding: CredentialBinding = {
    connectionId,
    credentialKind,
    credentialStatus: 'metadata_only',
    secretRef: null,
    updatedAt: Date.now(),
  };
  await invoke('upsert_credential_binding', { binding });
}

export async function deleteLocalCredentialBinding(connectionId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('delete_credential_binding', { connectionId });
}

export async function listLocalConnections(): Promise<ServerConnection[]> {
  const [profiles, bindings, groups] = await Promise.all([
    listLocalConnectionProfiles(),
    listLocalCredentialBindings(),
    listLocalConnectionGroups(),
  ]);
  const bindingMap = new Map(bindings.map((binding) => [binding.connectionId, binding]));
  const groupMap = new Map(groups.map((group) => [group.groupId, group]));
  return profiles.map((profile) =>
    toServerConnection(profile, bindingMap.get(profile.connectionId), groupMap)
  );
}

export async function saveLocalConnection(dto: ConnectionSaveDTO): Promise<ServerConnection> {
  const connectionId = dto.connectionId || nextLocalId('conn');
  const groupId = dto.groupId || DEFAULT_GROUP_ID;
  await upsertLocalConnectionProfile({
    ...dto,
    connectionId,
    groupId,
    executionTarget: 'remote_terminal',
  });
  await upsertLocalCredentialBinding(connectionId, dto);
  const connections = await listLocalConnections();
  const saved = connections.find((connection) => connection.connectionId === connectionId);
  if (!saved) {
    throw new Error('本地连接保存失败');
  }
  return saved;
}

export async function removeLocalConnection(connectionId: string): Promise<void> {
  await deleteLocalConnectionProfile(connectionId);
  await deleteLocalCredentialBinding(connectionId);
}

export async function createLocalConnectionGroup(groupName: string): Promise<ConnectionGroup> {
  const now = new Date().toISOString();
  const group: ConnectionGroup = {
    groupId: nextLocalId('group'),
    groupName,
    createdAt: now,
    updatedAt: now,
  };
  await upsertLocalConnectionGroup(group);
  return group;
}

export async function renameLocalConnectionGroup(
  groupId: string,
  groupName: string
): Promise<void> {
  const groups = await listLocalConnectionGroups();
  const existing = groups.find((group) => group.groupId === groupId);
  const now = new Date().toISOString();
  await upsertLocalConnectionGroup({
    groupId,
    groupName,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  });
}

export async function removeLocalConnectionGroup(groupId: string): Promise<void> {
  await deleteLocalConnectionGroup(groupId);
  const profiles = await listLocalConnectionProfiles();
  await Promise.all(
    profiles
      .filter((profile) => profile.groupId === groupId)
      .map((profile) => upsertLocalConnectionProfile({ ...profile, groupId: null }))
  );
}
