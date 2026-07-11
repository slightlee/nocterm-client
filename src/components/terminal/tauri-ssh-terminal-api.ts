import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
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

type SshOutputHandler = (event: TauriSshTerminalOutput) => void;
type SshExitHandler = (event: TauriSshTerminalExit) => void;

/** 与 local-terminal-api 相同：单例复用 Tauri 事件订阅，避免重复输出。 */
const sshOutputHandlers = new Set<SshOutputHandler>();
const sshExitHandlers = new Set<SshExitHandler>();
let sshOutputListenPromise: Promise<UnlistenFn> | null = null;
let sshExitListenPromise: Promise<UnlistenFn> | null = null;
let sshOutputUnlisten: UnlistenFn | null = null;
let sshExitUnlisten: UnlistenFn | null = null;

async function ensureSshOutputListening(): Promise<void> {
  if (sshOutputListenPromise) {
    await sshOutputListenPromise;
    return;
  }

  sshOutputListenPromise = listen<TauriSshTerminalOutput>('tauri-ssh-terminal-output', (event) => {
    for (const handler of sshOutputHandlers) {
      handler(event.payload);
    }
  });

  try {
    sshOutputUnlisten = await sshOutputListenPromise;
  } catch (error) {
    sshOutputListenPromise = null;
    throw error;
  }
}

async function ensureSshExitListening(): Promise<void> {
  if (sshExitListenPromise) {
    await sshExitListenPromise;
    return;
  }

  sshExitListenPromise = listen<TauriSshTerminalExit>('tauri-ssh-terminal-exit', (event) => {
    for (const handler of sshExitHandlers) {
      handler(event.payload);
    }
  });

  try {
    sshExitUnlisten = await sshExitListenPromise;
  } catch (error) {
    sshExitListenPromise = null;
    throw error;
  }
}

function releaseSshOutputListening(): void {
  if (sshOutputHandlers.size > 0) return;
  sshOutputUnlisten?.();
  sshOutputUnlisten = null;
  sshOutputListenPromise = null;
}

function releaseSshExitListening(): void {
  if (sshExitHandlers.size > 0) return;
  sshExitUnlisten?.();
  sshExitUnlisten = null;
  sshExitListenPromise = null;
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

export function onTauriSshTerminalOutput(handler: SshOutputHandler): Promise<UnlistenFn> {
  if (!isTauriSshTerminalAvailable()) return Promise.resolve(noopUnlisten());

  sshOutputHandlers.add(handler);
  return ensureSshOutputListening()
    .then(() => {
      return () => {
        sshOutputHandlers.delete(handler);
        releaseSshOutputListening();
      };
    })
    .catch((error) => {
      sshOutputHandlers.delete(handler);
      releaseSshOutputListening();
      throw error;
    });
}

export function onTauriSshTerminalExit(handler: SshExitHandler): Promise<UnlistenFn> {
  if (!isTauriSshTerminalAvailable()) return Promise.resolve(noopUnlisten());

  sshExitHandlers.add(handler);
  return ensureSshExitListening()
    .then(() => {
      return () => {
        sshExitHandlers.delete(handler);
        releaseSshExitListening();
      };
    })
    .catch((error) => {
      sshExitHandlers.delete(handler);
      releaseSshExitListening();
      throw error;
    });
}
