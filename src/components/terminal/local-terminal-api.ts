import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

import { isTauriRuntime, noopUnlisten } from '../../shared/utils/tauri-runtime';
import type { TerminalEnvironmentPatch } from './terminal-environment';

interface OpenLocalTerminalResponse {
  terminalId: string;
  platform: string;
  shell: string;
  arch: string;
  osVersion?: string;
  user?: string;
}

export interface OpenLocalTerminalResult {
  terminalId: string;
  environment: TerminalEnvironmentPatch;
}

interface LocalTerminalOutputEvent {
  terminalId: string;
  data: string;
}

interface LocalTerminalExitEvent {
  terminalId: string;
  code: number | null;
}

export function isLocalTerminalAvailable(): boolean {
  return isTauriRuntime();
}

export async function openLocalTerminal(
  cols: number,
  rows: number
): Promise<OpenLocalTerminalResult> {
  const data = await invoke<OpenLocalTerminalResponse>('open_local_terminal', { cols, rows });
  return {
    terminalId: data.terminalId,
    environment: {
      target: 'local_terminal',
      platform: data.platform,
      shell: data.shell,
      arch: data.arch,
      osVersion: data.osVersion,
      user: data.user,
    },
  };
}

export function writeLocalTerminal(terminalId: string, data: string): Promise<void> {
  return invoke<void>('write_local_terminal', { terminalId, data });
}

export function resizeLocalTerminal(terminalId: string, cols: number, rows: number): Promise<void> {
  return invoke<void>('resize_local_terminal', { terminalId, cols, rows });
}

export function closeLocalTerminal(terminalId: string): Promise<void> {
  return invoke<void>('close_local_terminal', { terminalId });
}

export function onLocalTerminalOutput(
  handler: (event: LocalTerminalOutputEvent) => void
): Promise<UnlistenFn> {
  if (!isLocalTerminalAvailable()) return Promise.resolve(noopUnlisten());
  return listen<LocalTerminalOutputEvent>('local-terminal-output', (event) => {
    handler(event.payload);
  });
}

export function onLocalTerminalExit(
  handler: (event: LocalTerminalExitEvent) => void
): Promise<UnlistenFn> {
  if (!isLocalTerminalAvailable()) return Promise.resolve(noopUnlisten());
  return listen<LocalTerminalExitEvent>('local-terminal-exit', (event) => {
    handler(event.payload);
  });
}
