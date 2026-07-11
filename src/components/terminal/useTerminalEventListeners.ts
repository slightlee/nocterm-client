import { useEffect, useRef, useState } from 'react';
import { useConnectionStore } from '../connection/connection-store';
import {
  isLocalTerminalAvailable,
  onLocalTerminalExit,
  onLocalTerminalOutput,
} from './local-terminal-api';
import { onTauriSshTerminalExit, onTauriSshTerminalOutput } from './tauri-ssh-terminal-api';
import { useTerminalStore } from './terminal-store';
import { appendOutputBuffer, readOutputBuffer } from './terminal-output-buffer';
import { isTerminalOutputSilent } from './terminal-output-visibility';
import { emitTerminalExit, emitTerminalOutput } from './terminal-ui-events';
import type { TerminalSessionRuntime } from './terminal-session-runtime';
import type { TerminalSession } from './terminal-types';
import {
  formatSshDisconnectMessage,
  isTauriSshSession,
  resolveSshDisconnectMessage,
} from './terminal-tabs-model';

interface UseTerminalEventListenersOptions {
  runtime: TerminalSessionRuntime;
  scheduleCwdParse: (connectionId: string, data: string) => void;
  scheduleRemoteProbe: (session: TerminalSession, terminalId: string) => void;
}

export function useTerminalEventListeners({
  runtime,
  scheduleCwdParse,
  scheduleRemoteProbe,
}: UseTerminalEventListenersOptions) {
  const setTerminalId = useTerminalStore((s) => s.setTerminalId);
  const setWsStatus = useTerminalStore((s) => s.setWsStatus);
  const markConnectionDisconnected = useConnectionStore((s) => s.markConnectionDisconnected);
  const setConnectionLastError = useConnectionStore((s) => s.setConnectionLastError);
  const clearConnectionLastError = useConnectionStore((s) => s.clearConnectionLastError);
  const [localTerminalEventsReady, setLocalTerminalEventsReady] = useState(
    !isLocalTerminalAvailable()
  );
  const [tauriSshTerminalEventsReady, setTauriSshTerminalEventsReady] = useState(false);

  const runtimeRef = useRef(runtime);
  runtimeRef.current = runtime;
  const scheduleCwdParseRef = useRef(scheduleCwdParse);
  const scheduleRemoteProbeRef = useRef(scheduleRemoteProbe);
  scheduleCwdParseRef.current = scheduleCwdParse;
  scheduleRemoteProbeRef.current = scheduleRemoteProbe;

  useEffect(() => {
    if (!isLocalTerminalAvailable()) return;

    let disposed = false;
    let unlistenOutput: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;

    const outputListener = onLocalTerminalOutput(({ terminalId, data }) => {
      if (disposed) return;
      const session = useTerminalStore
        .getState()
        .sessions.find((s) => s.kind === 'local' && s.terminalId === terminalId);
      if (!session) return;

      if (session.wsStatus !== 'open') {
        setWsStatus(session.connectionId, 'open');
      }
      appendOutputBuffer(session.connectionId, data, terminalId);
      runtimeRef.current.write(session.connectionId, data);
      scheduleCwdParseRef.current(session.connectionId, data);
    }).then((unlisten) => {
      if (disposed) {
        unlisten();
        return;
      }
      unlistenOutput = unlisten;
    });

    const exitListener = onLocalTerminalExit(({ terminalId, code }) => {
      if (disposed) return;
      const session = useTerminalStore
        .getState()
        .sessions.find((s) => s.kind === 'local' && s.terminalId === terminalId);
      if (!session) return;

      setWsStatus(session.connectionId, 'closed');
      emitTerminalExit({ connectionId: session.connectionId, terminalId, code });
      runtimeRef.current.write(session.connectionId, '\r\n\x1b[33m[本地终端已退出]\x1b[0m\r\n');
    }).then((unlisten) => {
      if (disposed) {
        unlisten();
        return;
      }
      unlistenExit = unlisten;
    });

    Promise.all([outputListener, exitListener]).then(() => {
      if (!disposed) {
        setLocalTerminalEventsReady(true);
      }
    });

    return () => {
      disposed = true;
      setLocalTerminalEventsReady(false);
      unlistenOutput?.();
      unlistenExit?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlistenOutput: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;

    const outputListener = onTauriSshTerminalOutput(({ terminalId, connectionId, data }) => {
      if (disposed) return;
      const session = useTerminalStore
        .getState()
        .sessions.find(
          (s) =>
            isTauriSshSession(s) && (s.terminalId === terminalId || s.connectionId === connectionId)
        );
      if (!session) return;

      if (!session.terminalId) {
        setTerminalId(session.connectionId, terminalId);
      }
      if (session.wsStatus !== 'open') {
        setWsStatus(session.connectionId, 'open');
      }
      clearConnectionLastError(session.connectionId);
      if (isTerminalOutputSilent(session.connectionId, terminalId)) {
        emitTerminalOutput({ connectionId: session.connectionId, terminalId, data });
        return;
      }
      appendOutputBuffer(session.connectionId, data, terminalId);
      runtimeRef.current.write(session.connectionId, data);
      scheduleCwdParseRef.current(session.connectionId, data);
      scheduleRemoteProbeRef.current(session, terminalId);
    }).then((unlisten) => {
      if (disposed) {
        unlisten();
        return;
      }
      unlistenOutput = unlisten;
    });

    const exitListener = onTauriSshTerminalExit(({ terminalId, connectionId, code }) => {
      if (disposed) return;
      const session = useTerminalStore
        .getState()
        .sessions.find(
          (s) =>
            isTauriSshSession(s) && (s.terminalId === terminalId || s.connectionId === connectionId)
        );
      if (!session) return;

      if (!session.terminalId) {
        setTerminalId(session.connectionId, terminalId);
      }
      setWsStatus(session.connectionId, 'closed');
      emitTerminalExit({ connectionId: session.connectionId, terminalId, code });
      markConnectionDisconnected(session.connectionId);
      const message = resolveSshDisconnectMessage(readOutputBuffer(session.connectionId), 'closed');
      if (message.title !== '连接已断开') {
        setConnectionLastError(
          session.connectionId,
          message.detail ? `${message.title}：${message.detail}` : message.title
        );
      }
      const visibleMessage = formatSshDisconnectMessage(message);
      appendOutputBuffer(session.connectionId, visibleMessage);
      runtimeRef.current.write(session.connectionId, visibleMessage);
    }).then((unlisten) => {
      if (disposed) {
        unlisten();
        return;
      }
      unlistenExit = unlisten;
    });

    Promise.all([outputListener, exitListener]).then(() => {
      if (!disposed) {
        setTauriSshTerminalEventsReady(true);
      }
    });

    return () => {
      disposed = true;
      setTauriSshTerminalEventsReady(false);
      unlistenOutput?.();
      unlistenExit?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    localTerminalEventsReady,
    tauriSshTerminalEventsReady,
  };
}
