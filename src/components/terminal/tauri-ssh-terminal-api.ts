import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { isTauriRuntime, noopUnlisten } from '../../shared/utils/tauri-runtime';

interface TauriSshTerminalOpenResponse {
  terminalId: string;
}

interface TauriSshTerminalOutput {
  terminalId: string;
  connectionId: string;
  data: string;
}

interface TauriSshTerminalExit {
  terminalId: string;
  connectionId: string;
  code: number | null;
}

export function isTauriSshTerminalAvailable(): boolean {
  return isTauriRuntime();
}

export async function openTauriSshTerminal(
  connectionId: string,
  cols: number,
  rows: number
): Promise<string> {
  const data = await invoke<TauriSshTerminalOpenResponse>('open_tauri_ssh_terminal', {
    connectionId,
    cols,
    rows,
  });
  return data.terminalId;
}

export function writeTauriSshTerminal(terminalId: string, data: string): Promise<void> {
  return invoke<void>('write_tauri_ssh_terminal', { terminalId, data });
}

export function resizeTauriSshTerminal(
  terminalId: string,
  cols: number,
  rows: number
): Promise<void> {
  return invoke<void>('resize_tauri_ssh_terminal', { terminalId, cols, rows });
}

export function closeTauriSshTerminal(terminalId: string): Promise<void> {
  return invoke<void>('close_tauri_ssh_terminal', { terminalId });
}

export function onTauriSshTerminalOutput(
  handler: (event: TauriSshTerminalOutput) => void
): Promise<() => void> {
  if (!isTauriSshTerminalAvailable()) return Promise.resolve(noopUnlisten());
  return listen<TauriSshTerminalOutput>('tauri-ssh-terminal-output', (event) => {
    handler(event.payload);
  });
}

export function onTauriSshTerminalExit(
  handler: (event: TauriSshTerminalExit) => void
): Promise<() => void> {
  if (!isTauriSshTerminalAvailable()) return Promise.resolve(noopUnlisten());
  return listen<TauriSshTerminalExit>('tauri-ssh-terminal-exit', (event) => {
    handler(event.payload);
  });
}
