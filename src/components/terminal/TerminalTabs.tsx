import { useEffect, useRef, useCallback } from 'react';
import { useTerminalStore } from './terminal-store';
import { openTerminal, closeTerminal } from './terminal-api';
import { WsManager } from '../../shared/api/ws-manager';
import Terminal from './Terminal';
import type { WsTerminalMessage } from './terminal-types';
import styles from './TerminalTabs.module.css';

const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8080';

/** 每个 session 的 WebSocket 管理 */
interface SessionWs {
  ws: WsManager;
  writeFn: ((data: string) => void) | null;
}

/** 终端 Tab 容器，管理多 Tab 切换和 WebSocket 分发 */
function TerminalTabs() {
  const { sessions, activeId, setActive, closeSession, setTerminalId, setWsStatus } =
    useTerminalStore();
  const wsMapRef = useRef<Map<string, SessionWs>>(new Map());

  // 为新 session 建立 WebSocket 连接
  useEffect(() => {
    for (const session of sessions) {
      if (wsMapRef.current.has(session.connectionId)) continue;

      setWsStatus(session.connectionId, 'connecting');

      openTerminal(session.connectionId)
        .then((terminalId) => {
          setTerminalId(session.connectionId, terminalId);

          const wsUrl = `${BASE_URL.replace(/^http/, 'ws')}/ws/terminal?terminalId=${terminalId}`;
          const entry: SessionWs = { ws: null as unknown as WsManager, writeFn: null };

          const ws = new WsManager({
            url: wsUrl,
            onMessage: (raw) => {
              try {
                const msg = JSON.parse(raw) as WsTerminalMessage;
                if (msg.type === 'output' && entry.writeFn) {
                  entry.writeFn(msg.data);
                } else if (msg.type === 'error') {
                  entry.writeFn?.(`\r\n\x1b[31m[Error] ${msg.message}\x1b[0m\r\n`);
                }
              } catch {
                // 忽略非 JSON 消息
              }
            },
            onStatus: (status) => {
              setWsStatus(session.connectionId, status);
            },
          });

          entry.ws = ws;
          ws.connect();
          wsMapRef.current.set(session.connectionId, entry);
        })
        .catch(() => {
          setWsStatus(session.connectionId, 'error');
        });
    }

    // 清理已移除的 session
    for (const [connId, entry] of wsMapRef.current) {
      if (!sessions.find((s) => s.connectionId === connId)) {
        entry.ws.close();
        wsMapRef.current.delete(connId);
      }
    }
  }, [sessions, setTerminalId, setWsStatus]);

  // 组件卸载时清理所有连接
  useEffect(() => {
    const wsMap = wsMapRef.current;
    return () => {
      for (const [, entry] of wsMap) {
        entry.ws.close();
      }
      wsMap.clear();
    };
  }, []);

  // Terminal 组件注册 write 函数
  const handleTerminalReady = useCallback((connectionId: string, write: (data: string) => void) => {
    const entry = wsMapRef.current.get(connectionId);
    if (entry) {
      entry.writeFn = write;
    }
  }, []);

  const handleSend = useCallback(
    (data: string) => {
      if (!activeId) return;
      const entry = wsMapRef.current.get(activeId);
      if (entry?.ws.isConnected) {
        const msg: WsTerminalMessage = { type: 'input', data };
        entry.ws.send(JSON.stringify(msg));
      }
    },
    [activeId]
  );

  const handleResize = useCallback(
    (cols: number, rows: number) => {
      if (!activeId) return;
      const entry = wsMapRef.current.get(activeId);
      if (entry?.ws.isConnected) {
        const msg: WsTerminalMessage = { type: 'resize', cols, rows };
        entry.ws.send(JSON.stringify(msg));
      }
    },
    [activeId]
  );

  const handleCloseTab = useCallback(
    (connectionId: string) => {
      const entry = wsMapRef.current.get(connectionId);
      if (entry) {
        entry.ws.close();
        wsMapRef.current.delete(connectionId);
      }
      const session = sessions.find((s) => s.connectionId === connectionId);
      if (session?.terminalId) {
        closeTerminal(session.terminalId).catch(() => {});
      }
      closeSession(connectionId);
    },
    [sessions, closeSession]
  );

  if (sessions.length === 0) return null;

  return (
    <div className={styles.container}>
      <div className={styles.tabBar}>
        {sessions.map((s) => (
          <div
            key={s.connectionId}
            className={`${styles.tab} ${s.connectionId === activeId ? styles.active : ''}`}
            onClick={() => setActive(s.connectionId)}
          >
            <span
              className={`${styles.tabDot} ${
                s.wsStatus === 'open'
                  ? styles.dotConnected
                  : s.wsStatus === 'connecting'
                    ? styles.dotConnecting
                    : s.wsStatus === 'error'
                      ? styles.dotError
                      : ''
              }`}
            />
            <span className={styles.tabName}>{s.connectionName}</span>
            <button
              className={styles.tabClose}
              onClick={(e) => {
                e.stopPropagation();
                handleCloseTab(s.connectionId);
              }}
              title="Close"
            >
              ×
            </button>
          </div>
        ))}
      </div>

      <div className={styles.terminalArea}>
        {sessions.map((s) => (
          <div
            key={s.connectionId}
            className={`${styles.terminalWrapper} ${s.connectionId === activeId ? '' : styles.hidden}`}
          >
            <Terminal
              session={s}
              onSend={handleSend}
              onResize={handleResize}
              onReady={(write) => handleTerminalReady(s.connectionId, write)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

export default TerminalTabs;
