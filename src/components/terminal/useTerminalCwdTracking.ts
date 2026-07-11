import { useCallback, useEffect, useRef } from 'react';
import { useTerminalStore } from './terminal-store';
import { CWD_PARSE_BUFFER_LIMIT, CWD_PARSE_DELAY_MS, extractCwd } from './terminal-tabs-model';

export function useTerminalCwdTracking() {
  const setCwd = useTerminalStore((s) => s.setCwd);
  const cwdBuffersRef = useRef<Map<string, string>>(new Map());
  const cwdTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const clearCwdTracking = useCallback((connectionId: string) => {
    cwdBuffersRef.current.delete(connectionId);
    const timer = cwdTimersRef.current.get(connectionId);
    if (timer) {
      clearTimeout(timer);
      cwdTimersRef.current.delete(connectionId);
    }
  }, []);

  const scheduleCwdParse = useCallback(
    (connectionId: string, data: string) => {
      const current = cwdBuffersRef.current.get(connectionId) ?? '';
      cwdBuffersRef.current.set(connectionId, (current + data).slice(-CWD_PARSE_BUFFER_LIMIT));

      if (cwdTimersRef.current.has(connectionId)) return;

      const timer = setTimeout(() => {
        cwdTimersRef.current.delete(connectionId);
        const buffered = cwdBuffersRef.current.get(connectionId);
        cwdBuffersRef.current.delete(connectionId);
        if (!buffered) return;

        const cwd = extractCwd(buffered);
        if (!cwd) return;

        const session = useTerminalStore
          .getState()
          .sessions.find((s) => s.connectionId === connectionId);
        if (session?.cwd !== cwd) {
          setCwd(connectionId, cwd);
        }
      }, CWD_PARSE_DELAY_MS);

      cwdTimersRef.current.set(connectionId, timer);
    },
    [setCwd]
  );

  useEffect(() => {
    const cwdTimers = cwdTimersRef.current;
    const cwdBuffers = cwdBuffersRef.current;
    return () => {
      for (const [, timer] of cwdTimers) {
        clearTimeout(timer);
      }
      cwdTimers.clear();
      cwdBuffers.clear();
    };
  }, []);

  return {
    scheduleCwdParse,
    clearCwdTracking,
  };
}
