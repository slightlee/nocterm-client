import { useCallback, useEffect } from 'react';
import { resizeLocalTerminal, writeLocalTerminal } from './local-terminal-api';
import { resizeTauriSshTerminal, writeTauriSshTerminal } from './tauri-ssh-terminal-api';
import { useTerminalStore } from './terminal-store';
import type { TerminalAppendOutputEvent } from './terminal-types';
import { appendOutputBuffer, readOutputBuffer } from './terminal-output-buffer';
import { TERMINAL_APPEND_OUTPUT_EVENT } from './terminal-ui-events';
import type { TerminalHandle } from './Terminal';
import type { TerminalSessionRuntime } from './terminal-session-runtime';
import {
  canEnterToReconnect,
  canResizeTransport,
  canWriteToTransport,
} from './terminal-session-state';
import { isTauriSshSession, resolveSshDisconnectMessage } from './terminal-tabs-model';

interface UseTerminalIOHandlersOptions {
  runtime: TerminalSessionRuntime;
  onReconnect: (connectionId: string) => void;
  queueRemoteProbeInput: (connectionId: string, data: string) => boolean;
}

export function useTerminalIoHandlers({
  runtime,
  onReconnect,
  queueRemoteProbeInput,
}: UseTerminalIOHandlersOptions) {
  const setWsStatus = useTerminalStore((s) => s.setWsStatus);

  useEffect(() => {
    let disposed = false;

    const handleAppendOutput = (event: Event) => {
      if (disposed) return;
      const detail = (event as CustomEvent<TerminalAppendOutputEvent>).detail;
      if (!detail?.connectionId || !detail.data) return;
      appendOutputBuffer(detail.connectionId, detail.data);
      runtime.write(detail.connectionId, detail.data);
    };

    window.addEventListener(TERMINAL_APPEND_OUTPUT_EVENT, handleAppendOutput);
    return () => {
      disposed = true;
      window.removeEventListener(TERMINAL_APPEND_OUTPUT_EVENT, handleAppendOutput);
    };
  }, [runtime]);

  const handleTerminalRef = useCallback(
    (connectionId: string, handle: TerminalHandle | null) => {
      runtime.setHandle(connectionId, handle);
    },
    [runtime]
  );

  const handleSend = useCallback(
    (connectionId: string, data: string) => {
      const session = useTerminalStore
        .getState()
        .sessions.find((s) => s.connectionId === connectionId);
      if (!session) return;

      if (session.kind === 'local') {
        if (session.terminalId && canWriteToTransport(session.wsStatus)) {
          writeLocalTerminal(session.terminalId, data).catch(() => {
            setWsStatus(connectionId, 'error');
          });
        }
        return;
      }

      if (isTauriSshSession(session)) {
        if (session.wsStatus === 'closed') {
          const message = resolveSshDisconnectMessage(readOutputBuffer(connectionId), 'closed');
          if (
            canEnterToReconnect(session.wsStatus, message.canReconnect) &&
            (data === '\r' || data === '\n' || data === '\r\n')
          ) {
            onReconnect(connectionId);
          }
          return;
        }

        if (session.terminalId && canWriteToTransport(session.wsStatus)) {
          if (queueRemoteProbeInput(connectionId, data)) return;
          writeTauriSshTerminal(session.terminalId, data).catch(() => {
            setWsStatus(connectionId, 'error');
          });
        }
      }
    },
    [onReconnect, queueRemoteProbeInput, setWsStatus]
  );

  const handleResize = useCallback(
    (connectionId: string, cols: number, rows: number) => {
      const session = useTerminalStore
        .getState()
        .sessions.find((s) => s.connectionId === connectionId);
      if (!session?.terminalId || !canResizeTransport(session.wsStatus)) return;

      if (session.kind === 'local') {
        resizeLocalTerminal(session.terminalId, cols, rows).catch(() => {
          setWsStatus(connectionId, 'error');
        });
        return;
      }

      if (isTauriSshSession(session)) {
        resizeTauriSshTerminal(session.terminalId, cols, rows).catch(() => {
          setWsStatus(connectionId, 'error');
        });
      }
    },
    [setWsStatus]
  );

  return {
    handleTerminalRef,
    handleSend,
    handleResize,
  };
}
