import { useCallback, useEffect, useRef } from 'react';
import { useConnectionStore } from '../connection/connection-store';
import { useTerminalStore } from './terminal-store';
import { appendOutputBuffer, clearOutputBuffer } from './terminal-output-buffer';
import {
  resolveTerminalSessionProvider,
  type OpenTerminalSessionResult,
} from './terminal-session-provider';
import type { TerminalSessionRuntime } from './terminal-session-runtime';
import {
  getTerminalIdToClose,
  shouldAutoOpenSession,
  shouldMarkOpenOnProviderReady,
} from './terminal-session-state';
import type { TerminalSession } from './terminal-types';

interface RemoteProbeControls {
  clearProbe: (connectionId: string) => void;
  clearAllProbes: () => void;
}

interface UseTerminalSessionLifecycleOptions {
  connectionIds: string;
  localTerminalEventsReady: boolean;
  tauriSshTerminalEventsReady: boolean;
  runtime: TerminalSessionRuntime;
  clearCwdTracking: (connectionId: string) => void;
  remoteProbe: RemoteProbeControls;
}

export function useTerminalSessionLifecycle({
  connectionIds,
  localTerminalEventsReady,
  tauriSshTerminalEventsReady,
  runtime,
  clearCwdTracking,
  remoteProbe,
}: UseTerminalSessionLifecycleOptions) {
  const closeSession = useTerminalStore((s) => s.closeSession);
  const setTerminalId = useTerminalStore((s) => s.setTerminalId);
  const setEnvironment = useTerminalStore((s) => s.setEnvironment);
  const setWsStatus = useTerminalStore((s) => s.setWsStatus);
  const resetTransport = useTerminalStore((s) => s.resetTransport);
  const disconnectFromServer = useConnectionStore((s) => s.disconnectFromServer);
  const setConnectionLastError = useConnectionStore((s) => s.setConnectionLastError);
  const clearConnectionLastError = useConnectionStore((s) => s.clearConnectionLastError);
  const remoteProbeRef = useRef(remoteProbe);
  remoteProbeRef.current = remoteProbe;

  const writeConnectionOpenError = useCallback(
    (connectionId: string, err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      const data = `\r\n\x1b[31m[连接失败] ${message}\x1b[0m\r\n`;
      appendOutputBuffer(connectionId, data);
      runtime.write(connectionId, data);
      setWsStatus(connectionId, 'error');
      setConnectionLastError(connectionId, message);
    },
    [runtime, setConnectionLastError, setWsStatus]
  );

  const handleTerminalOpenResult = useCallback(
    (session: TerminalSession, result: OpenTerminalSessionResult) => {
      setTerminalId(session.connectionId, result.terminalId);
      if (result.environment) {
        setEnvironment(session.connectionId, result.environment);
      }
      // local / remote 统一：provider 就绪即 open，避免本地只能等首包才变绿。
      if (shouldMarkOpenOnProviderReady()) {
        setWsStatus(session.connectionId, 'open');
      }
    },
    [setEnvironment, setTerminalId, setWsStatus]
  );

  const cleanupSessionState = useCallback(
    (connectionId: string) => {
      runtime.clearSession(connectionId);
      clearCwdTracking(connectionId);
      remoteProbeRef.current.clearProbe(connectionId);
    },
    [clearCwdTracking, runtime]
  );

  const openSession = useCallback(
    (session: TerminalSession) => {
      if (session.kind === 'local' && !localTerminalEventsReady) {
        setWsStatus(session.connectionId, 'connecting');
        return;
      }

      if (session.kind === 'remote' && !tauriSshTerminalEventsReady) {
        setWsStatus(session.connectionId, 'connecting');
        return;
      }

      const token = runtime.beginOpen(session.connectionId);
      if (!token) return;

      if (session.kind === 'remote') {
        clearConnectionLastError(session.connectionId);
      }
      setWsStatus(session.connectionId, 'connecting');

      const provider = resolveTerminalSessionProvider(session.kind);
      if (!provider.isAvailable()) {
        runtime.clearPendingOpen(session.connectionId, token);
        setWsStatus(session.connectionId, 'error');
        return;
      }

      provider
        .open({
          connectionId: session.connectionId,
          cols: session.cols,
          rows: session.rows,
        })
        .then((result) => {
          if (!runtime.isMounted() || !runtime.isOpenCurrent(session.connectionId, token)) {
            provider.close(result.terminalId).catch(() => {});
            runtime.clearPendingOpen(session.connectionId, token);
            return;
          }
          runtime.clearPendingOpen(session.connectionId, token);
          handleTerminalOpenResult(session, result);
        })
        .catch((err: unknown) => {
          runtime.clearPendingOpen(session.connectionId, token);
          writeConnectionOpenError(session.connectionId, err);
        });
    },
    [
      clearConnectionLastError,
      handleTerminalOpenResult,
      localTerminalEventsReady,
      runtime,
      setWsStatus,
      tauriSshTerminalEventsReady,
      writeConnectionOpenError,
    ]
  );

  const handleCloseTab = useCallback(
    (connectionId: string) => {
      const session = useTerminalStore
        .getState()
        .sessions.find((s) => s.connectionId === connectionId);

      if (session?.terminalId) {
        resolveTerminalSessionProvider(session.kind)
          .close(session.terminalId)
          .catch(() => {});
      }
      if (session?.kind !== 'local') {
        disconnectFromServer(connectionId).catch(() => {});
      }

      cleanupSessionState(connectionId);
      closeSession(connectionId);
    },
    [cleanupSessionState, closeSession, disconnectFromServer]
  );

  const handleReconnect = useCallback(
    (connectionId: string) => {
      const session = useTerminalStore
        .getState()
        .sessions.find((s) => s.connectionId === connectionId);
      if (!session) return;

      runtime.prepareReconnect(connectionId);
      remoteProbeRef.current.clearProbe(connectionId);

      // 重连状态机：先关旧 PTY → 清空 terminalId → 再 open。
      const oldTerminalId = getTerminalIdToClose(session);
      if (oldTerminalId) {
        resolveTerminalSessionProvider(session.kind)
          .close(oldTerminalId)
          .catch(() => {});
      }

      resetTransport(connectionId, 'connecting');
      openSession({ ...session, terminalId: null, wsStatus: 'connecting' });
    },
    [openSession, resetTransport, runtime]
  );

  useEffect(() => {
    runtime.setMounted(true);
    return () => {
      runtime.setMounted(false);
      for (const session of useTerminalStore.getState().sessions) {
        if (session.terminalId) {
          resolveTerminalSessionProvider(session.kind)
            .close(session.terminalId)
            .catch(() => {});
        }
        clearOutputBuffer(session.connectionId);
        // 卸载后清掉假连接态，避免重挂载时因 terminalId 仍在而跳过 open。
        resetTransport(session.connectionId, 'closed');
      }
      remoteProbeRef.current.clearAllProbes();
      runtime.clearAll();
    };
    // runtime 用稳定实例；仅在 TerminalTabs 卸载时清理。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const currentSessions = useTerminalStore.getState().sessions;

    for (const session of currentSessions) {
      if (!shouldAutoOpenSession(session, runtime.hasPendingOpen(session.connectionId))) {
        continue;
      }
      openSession(session);
    }

    for (const connId of runtime.handleConnectionIds()) {
      if (!currentSessions.find((s) => s.connectionId === connId)) {
        cleanupSessionState(connId);
      }
    }
  }, [
    cleanupSessionState,
    connectionIds,
    localTerminalEventsReady,
    openSession,
    runtime,
    tauriSshTerminalEventsReady,
  ]);

  return {
    handleCloseTab,
    handleReconnect,
  };
}
