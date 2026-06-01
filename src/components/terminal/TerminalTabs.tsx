import { useRef, useEffect, useCallback } from 'react';
import { useTerminalStore } from './terminal-store';
import Terminal from './Terminal';
import type { WsTerminalMessage } from './terminal-types';
import styles from './TerminalTabs.module.css';

/** 终端 Tab 容器，管理多 Tab 切换和 WebSocket 分发 */
function TerminalTabs() {
  const { sessions, activeId, setActive, closeSession } = useTerminalStore();
  const wsRef = useRef<WebSocket | null>(null);

  // WebSocket 连接（后续由 ws-manager 管理，当前简化实现）
  const getWs = useCallback((): WebSocket | null => wsRef.current, []);

  const handleSend = useCallback(
    (data: string) => {
      if (!activeId) return;
      const ws = getWs();
      if (ws?.readyState === WebSocket.OPEN) {
        const msg: WsTerminalMessage = { type: 'input', connectionId: activeId, data };
        ws.send(JSON.stringify(msg));
      }
    },
    [activeId, getWs]
  );

  const handleResize = useCallback(
    (cols: number, rows: number) => {
      if (!activeId) return;
      const ws = getWs();
      if (ws?.readyState === WebSocket.OPEN) {
        const msg: WsTerminalMessage = { type: 'resize', connectionId: activeId, cols, rows };
        ws.send(JSON.stringify(msg));
      }
    },
    [activeId, getWs]
  );

  // 清理 WebSocket
  useEffect(() => {
    const ws = wsRef.current;
    return () => {
      ws?.close();
    };
  }, []);

  if (sessions.length === 0) return null;

  return (
    <div className={styles.container}>
      {/* Tab 栏 */}
      <div className={styles.tabBar}>
        {sessions.map((s) => (
          <div
            key={s.connectionId}
            className={`${styles.tab} ${s.connectionId === activeId ? styles.active : ''}`}
            onClick={() => setActive(s.connectionId)}
          >
            <span className={styles.tabDot} />
            <span className={styles.tabName}>{s.connectionName}</span>
            <button
              className={styles.tabClose}
              onClick={(e) => {
                e.stopPropagation();
                closeSession(s.connectionId);
              }}
              title="Close"
            >
              ×
            </button>
          </div>
        ))}
      </div>

      {/* 终端区域 */}
      <div className={styles.terminalArea}>
        {sessions.map((s) => (
          <div
            key={s.connectionId}
            className={`${styles.terminalWrapper} ${s.connectionId === activeId ? '' : styles.hidden}`}
          >
            <Terminal session={s} onSend={handleSend} onResize={handleResize} />
          </div>
        ))}
      </div>
    </div>
  );
}

export default TerminalTabs;
