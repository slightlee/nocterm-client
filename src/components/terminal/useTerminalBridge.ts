import { useEffect, useRef } from 'react';
import { useConnectionStore } from '../connection/connection-store';
import { useTerminalStore } from './terminal-store';
import { clearOutputBuffer } from './terminal-output-buffer';

/** 监听连接状态变化，自动打开/关闭终端 Tab */
export function useTerminalBridge() {
  const connections = useConnectionStore((s) => s.connections);
  const openSession = useTerminalStore((s) => s.openSession);
  const closeSession = useTerminalStore((s) => s.closeSession);

  const prevConnectionsRef = useRef(connections);

  useEffect(() => {
    const prev = prevConnectionsRef.current;
    prevConnectionsRef.current = connections;

    for (const conn of connections) {
      const prevConn = prev.find((p) => p.connectionId === conn.connectionId);

      // 新连接上线 → 打开终端
      if (conn.status === 1 && (!prevConn || prevConn.status !== 1)) {
        openSession(conn.connectionId, conn.connectionName, conn.host, conn.executionTarget);
      }

      // 连接断开 → 关闭终端
      if (conn.status === 0 && prevConn?.status === 1) {
        const session = useTerminalStore
          .getState()
          .sessions.find((item) => item.connectionId === conn.connectionId);
        if (session?.wsStatus === 'error' || session?.wsStatus === 'closed') continue;
        clearOutputBuffer(conn.connectionId);
        closeSession(conn.connectionId);
      }
    }
  }, [connections, openSession, closeSession]);
}
