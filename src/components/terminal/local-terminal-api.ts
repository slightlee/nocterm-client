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

type LocalOutputHandler = (event: LocalTerminalOutputEvent) => void;
type LocalExitHandler = (event: LocalTerminalExitEvent) => void;

/**
 * Tauri listen 每次调用都会新增一条底层订阅。
 * React StrictMode / effect 重绑时若 unlisten 竞态失败，会出现重复输出（例如按 L 显示 LL）。
 * 这里用进程内单例把多路 handler 复用到同一条 Tauri 订阅上。
 */
const localOutputHandlers = new Set<LocalOutputHandler>();
const localExitHandlers = new Set<LocalExitHandler>();
let localOutputListenPromise: Promise<UnlistenFn> | null = null;
let localExitListenPromise: Promise<UnlistenFn> | null = null;
let localOutputUnlisten: UnlistenFn | null = null;
let localExitUnlisten: UnlistenFn | null = null;

async function ensureLocalOutputListening(): Promise<void> {
  if (localOutputListenPromise) {
    await localOutputListenPromise;
    return;
  }

  localOutputListenPromise = listen<LocalTerminalOutputEvent>('local-terminal-output', (event) => {
    for (const handler of localOutputHandlers) {
      handler(event.payload);
    }
  });

  try {
    localOutputUnlisten = await localOutputListenPromise;
  } catch (error) {
    localOutputListenPromise = null;
    throw error;
  }
}

async function ensureLocalExitListening(): Promise<void> {
  if (localExitListenPromise) {
    await localExitListenPromise;
    return;
  }

  localExitListenPromise = listen<LocalTerminalExitEvent>('local-terminal-exit', (event) => {
    for (const handler of localExitHandlers) {
      handler(event.payload);
    }
  });

  try {
    localExitUnlisten = await localExitListenPromise;
  } catch (error) {
    localExitListenPromise = null;
    throw error;
  }
}

function releaseLocalOutputListening(): void {
  if (localOutputHandlers.size > 0) return;
  localOutputUnlisten?.();
  localOutputUnlisten = null;
  localOutputListenPromise = null;
}

function releaseLocalExitListening(): void {
  if (localExitHandlers.size > 0) return;
  localExitUnlisten?.();
  localExitUnlisten = null;
  localExitListenPromise = null;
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

export function onLocalTerminalOutput(handler: LocalOutputHandler): Promise<UnlistenFn> {
  if (!isLocalTerminalAvailable()) return Promise.resolve(noopUnlisten());

  localOutputHandlers.add(handler);
  return ensureLocalOutputListening()
    .then(() => {
      return () => {
        localOutputHandlers.delete(handler);
        releaseLocalOutputListening();
      };
    })
    .catch((error) => {
      localOutputHandlers.delete(handler);
      releaseLocalOutputListening();
      throw error;
    });
}

export function onLocalTerminalExit(handler: LocalExitHandler): Promise<UnlistenFn> {
  if (!isLocalTerminalAvailable()) return Promise.resolve(noopUnlisten());

  localExitHandlers.add(handler);
  return ensureLocalExitListening()
    .then(() => {
      return () => {
        localExitHandlers.delete(handler);
        releaseLocalExitListening();
      };
    })
    .catch((error) => {
      localExitHandlers.delete(handler);
      releaseLocalExitListening();
      throw error;
    });
}
