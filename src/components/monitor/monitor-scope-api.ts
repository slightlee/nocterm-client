import { invoke } from '@tauri-apps/api/core';

export interface MonitorScopeConfig {
  selectedConnectionIds: string[];
  updatedAt: number;
}

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function readMonitorScopeConfig(): Promise<MonitorScopeConfig | null> {
  if (!isTauriRuntime()) return null;
  const config = await invoke<MonitorScopeConfig>('get_monitor_scope_config');
  return config.updatedAt > 0 ? config : null;
}

export async function saveMonitorScopeConfig(selectedConnectionIds: string[]): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('save_monitor_scope_config', { selectedConnectionIds });
}
