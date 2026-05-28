import { ipcInvoke } from './ipc';

export interface AppInfo {
  name: string;
  version: string;
  os: string;
  arch: string;
}

export interface SystemInfo {
  hostname: string;
  username: string;
  home_dir: string;
}

export async function getAppInfo(): Promise<AppInfo> {
  return ipcInvoke<AppInfo>('get_app_info');
}

export async function getSystemInfo(): Promise<SystemInfo> {
  return ipcInvoke<SystemInfo>('get_system_info');
}

export async function greet(name: string): Promise<string> {
  return ipcInvoke<string>('greet', { name });
}
