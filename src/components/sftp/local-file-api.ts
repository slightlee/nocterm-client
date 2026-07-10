import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isTauriRuntime, noopUnlisten } from '../../shared/utils/tauri-runtime';

export interface LocalFileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number | null;
  modifiedAt: number | null;
}

export interface LocalDirectoryListing {
  path: string;
  parent: string | null;
  entries: LocalFileEntry[];
}

export interface RemoteFileEntry {
  name: string;
  isDir: boolean;
  size: number | null;
  modifiedAt: number | null;
}

export interface RemoteDirectoryListing {
  path: string;
  parent: string | null;
  entries: RemoteFileEntry[];
}

export interface FileTransferStartResponse {
  taskId: string;
}

export interface FileTransferProgress {
  taskId: string;
  direction: 'upload' | 'download';
  fileName: string;
  transferred: number;
  total: number;
  status: 'running' | 'completed' | 'error' | 'cancelled';
  error: string | null;
}

export function isLocalFileApiAvailable(): boolean {
  return isTauriRuntime();
}

export function listLocalDir(path?: string): Promise<LocalDirectoryListing> {
  return invoke<LocalDirectoryListing>('list_local_dir', { path: path ?? null });
}

export function listRemoteDir(
  connectionId: string,
  path?: string
): Promise<RemoteDirectoryListing> {
  return invoke<RemoteDirectoryListing>('list_remote_dir', { connectionId, path: path ?? null });
}

export function uploadLocalToRemote(
  connectionId: string,
  localPath: string,
  remoteDir: string
): Promise<FileTransferStartResponse> {
  return invoke<FileTransferStartResponse>('upload_local_to_remote', {
    connectionId,
    localPath,
    remoteDir,
  });
}

export function downloadRemoteToLocal(
  connectionId: string,
  remotePath: string,
  localDir: string,
  total?: number | null,
  isDir?: boolean
): Promise<FileTransferStartResponse> {
  return invoke<FileTransferStartResponse>('download_remote_to_local', {
    connectionId,
    remotePath,
    localDir,
    total: total ?? null,
    isDir: isDir ?? false,
  });
}

export function localPathExists(path: string): Promise<boolean> {
  return invoke<boolean>('local_path_exists', { path });
}

export function remotePathExists(connectionId: string, remotePath: string): Promise<boolean> {
  return invoke<boolean>('remote_path_exists', { connectionId, remotePath });
}

export function createLocalDir(parent: string, name: string): Promise<void> {
  return invoke<void>('create_local_dir', { parent, name });
}

export function createRemoteDir(connectionId: string, parent: string, name: string): Promise<void> {
  return invoke<void>('create_remote_dir', { connectionId, parent, name });
}

export function renameLocalPath(path: string, newName: string): Promise<void> {
  return invoke<void>('rename_local_path', { path, newName });
}

export function renameRemotePath(
  connectionId: string,
  remotePath: string,
  newName: string
): Promise<void> {
  return invoke<void>('rename_remote_path', { connectionId, remotePath, newName });
}

export function cancelFileTransfer(taskId: string): Promise<void> {
  return invoke<void>('cancel_file_transfer', { taskId });
}

export function deleteLocalPath(path: string): Promise<void> {
  return invoke<void>('delete_local_path', { path });
}

export function deleteRemotePath(connectionId: string, remotePath: string): Promise<void> {
  return invoke<void>('delete_remote_path', { connectionId, remotePath });
}

export function onFileTransferProgress(
  handler: (progress: FileTransferProgress) => void
): Promise<UnlistenFn> {
  if (!isLocalFileApiAvailable()) return Promise.resolve(noopUnlisten());
  return listen<FileTransferProgress>('sftp-transfer-progress', (event) => {
    handler(event.payload);
  });
}
