import { invoke } from '@tauri-apps/api/core';
import type { IpcResponse, IpcOptions } from '../types/ipc';

const DEFAULT_TIMEOUT = 30000;

export class IpcError extends Error {
  constructor(
    message: string,
    public code?: string
  ) {
    super(message);
    this.name = 'IpcError';
  }
}

export async function ipcInvoke<T>(
  cmd: string,
  args?: Record<string, unknown>,
  options: IpcOptions = {}
): Promise<T> {
  const { showError = true, timeout = DEFAULT_TIMEOUT } = options;

  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new IpcError('请求超时', 'TIMEOUT')), timeout);
    });

    const result = await Promise.race([invoke<T>(cmd, args), timeoutPromise]);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const ipcError = new IpcError(message, 'INVOKE_ERROR');

    if (showError) {
      console.error(`[IPC] ${cmd} failed:`, message);
    }

    throw ipcError;
  }
}

export async function ipcCommand<T>(
  cmd: string,
  args?: Record<string, unknown>,
  options?: IpcOptions
): Promise<IpcResponse<T>> {
  try {
    const data = await ipcInvoke<T>(cmd, args, options);
    return { success: true, data };
  } catch (error) {
    const message = error instanceof IpcError ? error.message : '未知错误';
    return { success: false, error: message };
  }
}
