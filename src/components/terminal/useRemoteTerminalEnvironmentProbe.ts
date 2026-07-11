import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useTerminalStore } from './terminal-store';
import { probeRemoteTerminalEnvironment } from './terminal-environment-probe';
import { writeTauriSshTerminal } from './tauri-ssh-terminal-api';
import type { TerminalSession } from './terminal-types';
import { REMOTE_ENV_PROBE_DELAY_MS } from './terminal-tabs-model';

interface UseRemoteTerminalEnvironmentProbeOptions {
  /** 由 TerminalSessionRuntime.isMounted 提供，避免散落 mountedRef。 */
  isMounted: () => boolean;
  setTerminalError: (connectionId: string) => void;
}

export function useRemoteTerminalEnvironmentProbe({
  isMounted,
  setTerminalError,
}: UseRemoteTerminalEnvironmentProbeOptions) {
  const setEnvironment = useTerminalStore((s) => s.setEnvironment);
  const setCwd = useTerminalStore((s) => s.setCwd);
  const isMountedRef = useRef(isMounted);
  isMountedRef.current = isMounted;
  // 浏览器 setTimeout 返回 number；避免与 @types/node 的 Timeout 交叉冲突。
  const timersRef = useRef(new Map<string, number>());
  const startedRef = useRef(new Set<string>());
  const runningRef = useRef(new Set<string>());
  const inputQueuesRef = useRef(new Map<string, string[]>());

  const flushQueuedInput = useCallback(
    (connectionId: string, terminalId: string) => {
      const queuedInput = inputQueuesRef.current.get(connectionId);
      inputQueuesRef.current.delete(connectionId);
      if (!queuedInput?.length) return;

      for (const data of queuedInput) {
        writeTauriSshTerminal(terminalId, data).catch(() => {
          setTerminalError(connectionId);
        });
      }
    },
    [setTerminalError]
  );

  const startProbe = useCallback(
    (session: TerminalSession, terminalId: string) => {
      if (session.kind !== 'remote' || session.executionTarget !== 'remote_terminal') return;

      runningRef.current.add(session.connectionId);
      probeRemoteTerminalEnvironment({
        connectionId: session.connectionId,
        terminalId,
        executionTarget: session.executionTarget,
      })
        .then((environment) => {
          if (!isMountedRef.current()) return;
          const current = useTerminalStore
            .getState()
            .sessions.find((item) => item.connectionId === session.connectionId);
          if (!current || current.terminalId !== terminalId) return;

          setEnvironment(session.connectionId, environment);
          if (environment.cwd && current.cwd !== environment.cwd) {
            setCwd(session.connectionId, environment.cwd);
          }
        })
        .finally(() => {
          runningRef.current.delete(session.connectionId);
          const current = useTerminalStore
            .getState()
            .sessions.find((item) => item.connectionId === session.connectionId);
          if (current?.terminalId === terminalId && current.wsStatus !== 'closed') {
            flushQueuedInput(session.connectionId, terminalId);
          } else {
            inputQueuesRef.current.delete(session.connectionId);
          }
        });
    },
    [flushQueuedInput, setCwd, setEnvironment]
  );

  const scheduleProbe = useCallback(
    (session: TerminalSession, terminalId: string) => {
      if (session.kind !== 'remote' || session.executionTarget !== 'remote_terminal') return;
      if (startedRef.current.has(session.connectionId)) return;
      if (timersRef.current.has(session.connectionId)) return;

      const timer = window.setTimeout(() => {
        timersRef.current.delete(session.connectionId);
        const current = useTerminalStore
          .getState()
          .sessions.find((item) => item.connectionId === session.connectionId);
        if (!current || current.terminalId !== terminalId || current.wsStatus !== 'open') {
          return;
        }
        startedRef.current.add(session.connectionId);
        startProbe(current, terminalId);
      }, REMOTE_ENV_PROBE_DELAY_MS);

      timersRef.current.set(session.connectionId, timer as unknown as number);
    },
    [startProbe]
  );

  const queueInputIfRunning = useCallback((connectionId: string, data: string) => {
    if (!runningRef.current.has(connectionId)) return false;
    const queuedInput = inputQueuesRef.current.get(connectionId) ?? [];
    queuedInput.push(data);
    inputQueuesRef.current.set(connectionId, queuedInput);
    return true;
  }, []);

  const clearProbe = useCallback((connectionId: string) => {
    startedRef.current.delete(connectionId);
    runningRef.current.delete(connectionId);
    inputQueuesRef.current.delete(connectionId);
    const timer = timersRef.current.get(connectionId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(connectionId);
    }
  }, []);

  const clearAllProbes = useCallback(() => {
    for (const [, timer] of timersRef.current) {
      window.clearTimeout(timer);
    }
    timersRef.current.clear();
    startedRef.current.clear();
    runningRef.current.clear();
    inputQueuesRef.current.clear();
  }, []);

  useEffect(() => clearAllProbes, [clearAllProbes]);

  return useMemo(
    () => ({
      scheduleProbe,
      queueInputIfRunning,
      clearProbe,
      clearAllProbes,
    }),
    [clearAllProbes, clearProbe, queueInputIfRunning, scheduleProbe]
  );
}
