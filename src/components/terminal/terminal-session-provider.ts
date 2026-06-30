import {
  closeLocalTerminal,
  isLocalTerminalAvailable,
  openLocalTerminal,
} from './local-terminal-api';
import {
  closeTauriSshTerminal,
  isTauriSshTerminalAvailable,
  openTauriSshTerminal,
} from './tauri-ssh-terminal-api';
import type { TerminalSession } from './terminal-types';

/** 打开终端会话时的上下文参数。 */
export interface OpenTerminalSessionOptions {
  connectionId: string;
  cols: number;
  rows: number;
}

/** 终端会话提供者接口。 */
export interface TerminalSessionProvider {
  isAvailable(): boolean;
  open(options: OpenTerminalSessionOptions): Promise<string>;
  close(terminalId: string): Promise<void>;
}

const localPtyProvider: TerminalSessionProvider = {
  isAvailable: isLocalTerminalAvailable,
  open: ({ cols, rows }) => openLocalTerminal(cols, rows),
  close: closeLocalTerminal,
};

const tauriSshProvider: TerminalSessionProvider = {
  isAvailable: isTauriSshTerminalAvailable,
  open: ({ connectionId, cols, rows }) => openTauriSshTerminal(connectionId, cols, rows),
  close: closeTauriSshTerminal,
};

export function resolveTerminalSessionProvider(
  kind: TerminalSession['kind']
): TerminalSessionProvider {
  if (kind === 'local') return localPtyProvider;
  return tauriSshProvider;
}
