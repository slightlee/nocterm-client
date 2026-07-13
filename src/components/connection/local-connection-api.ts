import { invoke } from '@tauri-apps/api/core';
import type {
  AuthType,
  ConnectionBackupFile,
  ConnectionGroup,
  ConnectionImportResult,
  ConnectionSaveDTO,
  CredentialBinding,
  CredentialKind,
  LocalConnectionProfile,
  ServerConnection,
} from './connection-types';
import { DEFAULT_SSH_CONFIG_IMPORT } from '../../shared/config/runtime-defaults';
import { isTauriRuntime } from '../../shared/utils/tauri-runtime';
import { DEFAULT_CONNECTION_ICON, normalizeConnectionIcon } from './connection-icon-meta';

const LEGACY_DEFAULT_GROUP_ID = 'default';
const LEGACY_DEFAULT_GROUP_NAME = '默认';
const BACKUP_SCHEMA = 'nocterm.connection-backup';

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
    icon: normalizeConnectionIcon(connection.icon),
    sortOrder: connection.sortOrder ?? null,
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

function isResolvableIdentityFilePath(path: string): boolean {
  return isAbsolutePath(path) || path.startsWith('~/');
}

function stripInlineComment(line: string): string {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if ((char === '"' || char === "'") && line[i - 1] !== '\\') {
      quote = quote === char ? null : quote || char;
    }
    if (char === '#' && quote === null) {
      return line.slice(0, i).trim();
    }
  }
  return line.trim();
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function isConcreteHost(pattern: string): boolean {
  return !pattern.includes('*') && !pattern.includes('?') && !pattern.startsWith('!');
}

async function expandIdentityFilePath(path: string): Promise<string> {
  const normalized = unquote(path);
  if (!normalized.startsWith('~/')) return normalized;
  const { homeDir } = await import('@tauri-apps/api/path');
  return `${await homeDir()}${normalized.slice(1)}`;
}

async function resolveLocalUsername(): Promise<string> {
  if (!isTauriRuntime()) return '';
  try {
    // SSH config 缺少 User 时优先沿用本机用户，避免静默生成 root 登录配置。
    const { homeDir } = await import('@tauri-apps/api/path');
    const home = (await homeDir()).replace(/[\\/]+$/, '');
    return home.split(/[\\/]/).pop() ?? '';
  } catch {
    return '';
  }
}

function nextLocalId(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `${prefix}-${crypto.randomUUID().split('-').join('')}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isAuthType(value: unknown): value is AuthType {
  return value === 1 || value === 2;
}

function isCredentialKind(value: unknown): value is CredentialKind {
  return value === 'password' || value === 'private_key' || value === 'ssh_agent';
}

function normalizeImportedBackup(value: unknown): ConnectionBackupFile {
  if (!isRecord(value) || value.schema !== BACKUP_SCHEMA || value.version !== 1) {
    throw new Error('备份文件格式不受支持');
  }

  const rawGroups = Array.isArray(value.groups) ? value.groups : [];
  const rawProfiles = Array.isArray(value.profiles) ? value.profiles : [];
  const rawCredentials = Array.isArray(value.credentials) ? value.credentials : [];

  const groups: ConnectionGroup[] = rawGroups.flatMap((item, index) => {
    if (!isRecord(item)) return [];
    const { groupId, groupName, createdAt, updatedAt } = item;
    if (
      typeof groupId !== 'string' ||
      typeof groupName !== 'string' ||
      typeof createdAt !== 'string' ||
      typeof updatedAt !== 'string'
    ) {
      return [];
    }
    return [
      {
        groupId,
        groupName,
        createdAt,
        updatedAt,
        sortOrder: typeof item.sortOrder === 'number' ? item.sortOrder : index,
      },
    ];
  });

  const profiles: LocalConnectionProfile[] = rawProfiles.flatMap((item) => {
    if (!isRecord(item)) return [];
    const { connectionId, connectionName, host, port, username, authType } = item;
    if (
      typeof connectionId !== 'string' ||
      typeof connectionName !== 'string' ||
      typeof host !== 'string' ||
      typeof port !== 'number' ||
      typeof username !== 'string' ||
      !isAuthType(authType)
    ) {
      return [];
    }
    return [
      {
        connectionId,
        connectionName,
        host,
        port,
        username,
        authType,
        groupId: typeof item.groupId === 'string' ? item.groupId : null,
        remark: typeof item.remark === 'string' ? item.remark : null,
        syncMode: 'local_only',
        executionTarget: 'remote_terminal',
        remoteInitialPath:
          typeof item.remoteInitialPath === 'string' ? item.remoteInitialPath : null,
        icon: normalizeConnectionIcon(item.icon),
        sortOrder: typeof item.sortOrder === 'number' ? item.sortOrder : null,
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
      },
    ];
  });

  const credentials: ConnectionBackupFile['credentials'] = rawCredentials.flatMap((item) => {
    if (!isRecord(item)) return [];
    if (typeof item.connectionId !== 'string' || !isCredentialKind(item.credentialKind)) {
      return [];
    }
    const credentialStatus =
      item.credentialStatus === 'bound' || item.credentialStatus === 'metadata_only'
        ? item.credentialStatus
        : 'metadata_only';
    return [
      {
        connectionId: item.connectionId,
        credentialKind: item.credentialKind,
        credentialStatus,
      },
    ];
  });

  return {
    schema: BACKUP_SCHEMA,
    version: 1,
    exportedAt: typeof value.exportedAt === 'string' ? value.exportedAt : new Date().toISOString(),
    groups,
    profiles,
    credentials,
  };
}

async function sshConfigBlockToConnections(
  hosts: string[],
  options: Partial<ConnectionSaveDTO>,
  groupId: string,
  sourcePath: string
): Promise<ConnectionSaveDTO[]> {
  const items: ConnectionSaveDTO[] = [];
  const fallbackUsername = await resolveLocalUsername();
  for (const alias of hosts.filter(isConcreteHost)) {
    const host = options.host || alias;
    const rawPrivateKeyPath = options.privateKeyPath || '';
    const privateKeyPath = isResolvableIdentityFilePath(rawPrivateKeyPath)
      ? await expandIdentityFilePath(rawPrivateKeyPath)
      : '';

    items.push({
      connectionName: alias,
      host,
      port: options.port || DEFAULT_SSH_CONFIG_IMPORT.port,
      username: options.username || fallbackUsername,
      authType: privateKeyPath ? 2 : 1,
      credentialKind: privateKeyPath ? 'private_key' : 'password',
      privateKeyPath,
      password: '',
      groupId,
      executionTarget: 'remote_terminal',
      remoteInitialPath: '',
      icon: DEFAULT_CONNECTION_ICON,
      remark: `从 ${sourcePath} 导入`,
    });
  }
  return items;
}

function toIsoTime(value: number | string | null | undefined): string {
  if (typeof value === 'number') return new Date(value).toISOString();
  if (typeof value === 'string' && value) return value;
  return new Date().toISOString();
}

function sortConnectionGroups(groups: ConnectionGroup[]): ConnectionGroup[] {
  return [...groups].sort((a, b) => {
    const av = typeof a.sortOrder === 'number' ? a.sortOrder : Number.MAX_SAFE_INTEGER;
    const bv = typeof b.sortOrder === 'number' ? b.sortOrder : Number.MAX_SAFE_INTEGER;
    if (av !== bv) return av - bv;
    return a.groupName.localeCompare(b.groupName, 'zh-Hans-CN');
  });
}

async function migrateLegacyDefaultGroup(groups: ConnectionGroup[]): Promise<ConnectionGroup[]> {
  const legacyGroup = groups.find(
    (group) =>
      group.groupId === LEGACY_DEFAULT_GROUP_ID && group.groupName === LEGACY_DEFAULT_GROUP_NAME
  );
  if (!legacyGroup) return groups;

  const profiles = await listLocalConnectionProfiles();
  await Promise.all(
    profiles
      .filter((profile) => profile.groupId === LEGACY_DEFAULT_GROUP_ID)
      .map((profile) =>
        upsertLocalConnectionProfile({
          ...profile,
          groupId: null,
          updatedAt: Date.now(),
        })
      )
  );
  await deleteLocalConnectionGroup(LEGACY_DEFAULT_GROUP_ID);
  return groups.filter((group) => group.groupId !== LEGACY_DEFAULT_GROUP_ID);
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
    icon: normalizeConnectionIcon(profile.icon),
    sortOrder: profile.sortOrder ?? null,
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
  return sortConnectionGroups(await migrateLegacyDefaultGroup(groups));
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
  const groupId = dto.groupId || undefined;
  const existingProfile = dto.connectionId
    ? (await listLocalConnectionProfiles()).find(
        (profile) => profile.connectionId === dto.connectionId
      )
    : undefined;
  await upsertLocalConnectionProfile({
    ...dto,
    connectionId,
    groupId,
    icon: dto.icon ?? existingProfile?.icon ?? DEFAULT_CONNECTION_ICON,
    sortOrder: dto.sortOrder ?? existingProfile?.sortOrder ?? Date.now(),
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

export async function moveLocalConnection(
  connectionId: string,
  groupId: string | null,
  sortOrder: number
): Promise<void> {
  const profiles = await listLocalConnectionProfiles();
  const profile = profiles.find((item) => item.connectionId === connectionId);
  if (!profile) throw new Error('连接配置不存在');
  await upsertLocalConnectionProfile({
    ...profile,
    groupId,
    sortOrder,
    updatedAt: Date.now(),
  });
}

export async function createLocalConnectionGroup(groupName: string): Promise<ConnectionGroup> {
  const now = new Date().toISOString();
  const groups = await listLocalConnectionGroups();
  const maxSort = groups.reduce((max, group) => {
    if (typeof group.sortOrder !== 'number') return max;
    return Math.max(max, group.sortOrder);
  }, -1);
  const group: ConnectionGroup = {
    groupId: nextLocalId('group'),
    groupName,
    createdAt: now,
    updatedAt: now,
    sortOrder: maxSort + 1,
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
    // 重命名保留原排序
    sortOrder: existing?.sortOrder ?? null,
  });
}

export async function removeLocalConnectionGroup(groupId: string): Promise<void> {
  const profiles = await listLocalConnectionProfiles();
  if (profiles.some((profile) => profile.groupId === groupId)) {
    throw new Error('请先移走或删除该分组下的连接');
  }
  await deleteLocalConnectionGroup(groupId);
}

export async function exportLocalConnectionsToFile(): Promise<string | null> {
  const [profiles, groups, bindings] = await Promise.all([
    listLocalConnectionProfiles(),
    listLocalConnectionGroups(),
    listLocalCredentialBindings(),
  ]);
  const backup: ConnectionBackupFile = {
    schema: BACKUP_SCHEMA,
    version: 1,
    exportedAt: new Date().toISOString(),
    groups,
    profiles,
    credentials: bindings.map((binding) => ({
      connectionId: binding.connectionId,
      credentialKind: binding.credentialKind,
      credentialStatus: binding.credentialStatus,
    })),
  };
  const content = JSON.stringify(backup, null, 2);
  const filename = `nocterm-connections-${backup.exportedAt.slice(0, 10)}.json`;

  if (!isTauriRuntime()) {
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
    return filename;
  }

  const { save } = await import('@tauri-apps/plugin-dialog');
  const { writeTextFile } = await import('@tauri-apps/plugin-fs');
  const selected = await save({
    defaultPath: filename,
    filters: [{ name: 'Nocterm Connection Backup', extensions: ['json'] }],
  });
  if (!selected) return null;
  await writeTextFile(selected, content);
  return selected;
}

export async function importLocalConnectionsFromFile(): Promise<ConnectionImportResult | null> {
  if (!isTauriRuntime()) return null;

  const { open } = await import('@tauri-apps/plugin-dialog');
  const { readTextFile } = await import('@tauri-apps/plugin-fs');
  const selected = await open({
    multiple: false,
    filters: [{ name: 'Nocterm Connection Backup', extensions: ['json'] }],
  });
  if (!selected || Array.isArray(selected)) return null;

  const backup = normalizeImportedBackup(JSON.parse(await readTextFile(selected)));
  await Promise.all(backup.groups.map((group) => upsertLocalConnectionGroup(group)));
  await Promise.all(backup.profiles.map((profile) => upsertLocalConnectionProfile(profile)));
  await Promise.all(
    backup.credentials.map((credential) => {
      const credentialStatus =
        credential.credentialKind === 'ssh_agent' && credential.credentialStatus === 'bound'
          ? 'bound'
          : 'metadata_only';
      return invoke('upsert_credential_binding', {
        binding: {
          connectionId: credential.connectionId,
          credentialKind: credential.credentialKind,
          credentialStatus,
          secretRef: null,
          updatedAt: Date.now(),
        } satisfies CredentialBinding,
      });
    })
  );

  return {
    groups: backup.groups.length,
    connections: backup.profiles.length,
    credentials: backup.credentials.length,
  };
}

export async function importConnectionsFromSshConfigFile(): Promise<ConnectionImportResult | null> {
  if (!isTauriRuntime()) return null;

  const { open } = await import('@tauri-apps/plugin-dialog');
  const { readTextFile } = await import('@tauri-apps/plugin-fs');
  const selected = await open({
    multiple: false,
  });
  if (!selected || Array.isArray(selected)) return null;

  const content = await readTextFile(selected);
  const groups = await listLocalConnectionGroups();
  let group = groups.find((item) => item.groupName === DEFAULT_SSH_CONFIG_IMPORT.groupName);
  if (!group) {
    group = await createLocalConnectionGroup(DEFAULT_SSH_CONFIG_IMPORT.groupName);
  }

  const imported: ConnectionSaveDTO[] = [];
  let currentHosts: string[] = [];
  let current: Partial<ConnectionSaveDTO> = {};

  const flush = async () => {
    if (currentHosts.length === 0) return;
    imported.push(
      ...(await sshConfigBlockToConnections(currentHosts, current, group!.groupId, selected))
    );
  };

  for (const rawLine of content.split(/\r?\n/)) {
    const line = stripInlineComment(rawLine);
    if (!line) continue;

    const match = /^([^\s]+)\s+(.+)$/.exec(line);
    if (!match) continue;

    const key = match[1].toLowerCase();
    const value = match[2].trim();
    if (key === 'host') {
      await flush();
      currentHosts = value.split(/\s+/).map(unquote);
      current = {};
      continue;
    }
    if (currentHosts.length === 0) continue;

    if (key === 'hostname') current.host = unquote(value);
    if (key === 'user') current.username = unquote(value);
    if (key === 'port') {
      const port = Number(value);
      if (Number.isInteger(port) && port > 0 && port <= 65535) current.port = port;
    }
    if (key === 'identityfile' && !current.privateKeyPath) {
      current.privateKeyPath = unquote(value);
    }
  }
  await flush();

  if (imported.length === 0) {
    throw new Error('未找到可导入的 Host 配置');
  }

  for (const dto of imported) {
    await saveLocalConnection(dto);
  }

  return {
    groups: group ? 1 : 0,
    connections: imported.length,
    credentials: imported.filter((item) => item.credentialKind === 'private_key').length,
  };
}
