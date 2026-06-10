import { useEffect, useRef, useCallback } from 'react';
import { useTerminalStore } from './terminal-store';
import { openTerminal, closeTerminal } from './terminal-api';
import { useConnectionStore } from '../connection/connection-store';
import { BASE_URL } from '../../shared/api/http-client';
import { WsManager } from '../../shared/api/ws-manager';
import ErrorBoundary from '../../shared/components/ErrorBoundary';
import Terminal from './Terminal';
import type { TerminalHandle } from './Terminal';
import type { WsTerminalMessage } from './terminal-types';
import styles from './TerminalTabs.module.css';

interface SessionWs {
  ws: WsManager;
}

/** 终端 Tab 容器，管理多 Tab 切换和 WebSocket 分发 */
function TerminalTabs() {
  const sessions = useTerminalStore((s) => s.sessions);
  const activeId = useTerminalStore((s) => s.activeId);
  const setActive = useTerminalStore((s) => s.setActive);
  const closeSession = useTerminalStore((s) => s.closeSession);
  const setTerminalId = useTerminalStore((s) => s.setTerminalId);
  const setWsStatus = useTerminalStore((s) => s.setWsStatus);
  const disconnectFromServer = useConnectionStore((s) => s.disconnectFromServer);
  const wsMapRef = useRef<Map<string, SessionWs>>(new Map());
  // 每个终端组件的 ref，用于获取 write 函数
  const terminalRefsMap = useRef<Map<string, TerminalHandle>>(new Map());

  const connectionIds = sessions.map((s) => s.connectionId).join(',');

  // 为新 session 建立 WebSocket 连接
  useEffect(() => {
    const currentSessions = useTerminalStore.getState().sessions;

    for (const session of currentSessions) {
      if (wsMapRef.current.has(session.connectionId)) continue;

      setWsStatus(session.connectionId, 'connecting');

      openTerminal(session.connectionId)
        .then((terminalId) => {
          setTerminalId(session.connectionId, terminalId);

          const wsUrl = `${BASE_URL.replace(/^http/, 'ws')}/ws/terminal?terminalId=${terminalId}`;

          const ws = new WsManager({
            url: wsUrl,
            onMessage: (raw) => {
              try {
                const msg = JSON.parse(raw) as WsTerminalMessage;
                const handle = terminalRefsMap.current.get(session.connectionId);
                if (!handle) return;
                if (msg.type === 'output') {
                  handle.write(msg.data);
                } else if (msg.type === 'error') {
                  handle.write(`\r\n\x1b[31m[Error] ${msg.message}\x1b[0m\r\n`);
                  // 终端会话已失效，关闭 WebSocket，显示重连按钮
                  ws.close();
                  setWsStatus(session.connectionId, 'error');
                }
              } catch {
                // 忽略非 JSON 消息
              }
            },
            onStatus: (status) => {
              setWsStatus(session.connectionId, status);
            },
          });

          ws.connect();
          wsMapRef.current.set(session.connectionId, { ws });
        })
        .catch(() => {
          setWsStatus(session.connectionId, 'error');
        });
    }

    // 清理已移除的 session
    for (const [connId, entry] of wsMapRef.current) {
      if (!currentSessions.find((s) => s.connectionId === connId)) {
        entry.ws.close();
        wsMapRef.current.delete(connId);
        terminalRefsMap.current.delete(connId);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectionIds]);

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

  // Terminal ref 回调
  const handleTerminalRef = useCallback((connectionId: string, handle: TerminalHandle | null) => {
    if (handle) {
      terminalRefsMap.current.set(connectionId, handle);
    } else {
      terminalRefsMap.current.delete(connectionId);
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
      terminalRefsMap.current.delete(connectionId);
      const session = sessions.find((s) => s.connectionId === connectionId);
      if (session?.terminalId) {
        closeTerminal(session.terminalId).catch(() => {});
      }
      closeSession(connectionId);
      disconnectFromServer(connectionId).catch(() => {});
    },
    [sessions, closeSession, disconnectFromServer]
  );

  /** 重建 WebSocket 连接 */
  const handleReconnect = useCallback(
    (connectionId: string) => {
      // 关闭旧连接
      const oldEntry = wsMapRef.current.get(connectionId);
      if (oldEntry) {
        oldEntry.ws.close();
        wsMapRef.current.delete(connectionId);
      }

      const session = useTerminalStore
        .getState()
        .sessions.find((s) => s.connectionId === connectionId);
      if (!session) return;

      setWsStatus(connectionId, 'connecting');

      // 关闭旧终端，重新打开
      const cleanup = session.terminalId ? closeTerminal(session.terminalId) : Promise.resolve();

      cleanup
        .catch(() => {})
        .then(() => {
          openTerminal(connectionId)
            .then((terminalId) => {
              setTerminalId(connectionId, terminalId);

              const wsUrl = `${BASE_URL.replace(/^http/, 'ws')}/ws/terminal?terminalId=${terminalId}`;

              const ws = new WsManager({
                url: wsUrl,
                onMessage: (raw) => {
                  try {
                    const msg = JSON.parse(raw) as WsTerminalMessage;
                    const handle = terminalRefsMap.current.get(connectionId);
                    if (!handle) return;
                    if (msg.type === 'output') {
                      handle.write(msg.data);
                    } else if (msg.type === 'error') {
                      handle.write(`\r\n\x1b[31m[Error] ${msg.message}\x1b[0m\r\n`);
                    }
                  } catch {
                    // 忽略非 JSON 消息
                  }
                },
                onStatus: (status) => {
                  setWsStatus(connectionId, status);
                },
              });

              ws.connect();
              wsMapRef.current.set(connectionId, { ws });
            })
            .catch(() => {
              setWsStatus(connectionId, 'error');
            });
        });
    },
    [setTerminalId, setWsStatus]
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
                    : s.wsStatus === 'error' || s.wsStatus === 'closed'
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
            <ErrorBoundary
              fallback={
                <div className={styles.errorFallback}>
                  <span className={styles.errorIcon}>⚠</span>
                  <span>Terminal crashed</span>
                  <button
                    className={styles.reconnectBtn}
                    onClick={() => handleReconnect(s.connectionId)}
                  >
                    Reconnect
                  </button>
                </div>
              }
            >
              <Terminal
                ref={(handle) => handleTerminalRef(s.connectionId, handle)}
                session={s}
                onSend={handleSend}
                onResize={handleResize}
              />
            </ErrorBoundary>

            {(s.wsStatus === 'error' || s.wsStatus === 'closed') && (
              <div className={styles.disconnectBanner}>
                <span className={styles.disconnectText}>Connection lost</span>
                <button
                  className={styles.reconnectBtn}
                  onClick={() => handleReconnect(s.connectionId)}
                >
                  Reconnect
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default TerminalTabs;
