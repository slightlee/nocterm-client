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

/** 后端错误码 */
const TERMINAL_NOT_FOUND = 'TERMINAL_NOT_FOUND';
const TERMINAL_CLOSED = 'TERMINAL_CLOSED';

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
  const terminalRefsMap = useRef<Map<string, TerminalHandle>>(new Map());
  /** 标记终端已销毁的连接（收到 TERMINAL_NOT_FOUND/CLOSED 时设置） */
  const deadTerminalsRef = useRef<Set<string>>(new Set());

  const connectionIds = sessions.map((s) => s.connectionId).join(',');

  /** handleReconnect 引用，供 createWsHandler 回调中使用（避免循环依赖） */
  const handleReconnectRef = useRef<(connectionId: string) => void>(() => {});

  /** 创建 WsManager，统一消息处理逻辑 */
  const createWsHandler = useCallback(
    (connectionId: string, terminalId: string) => {
      const ws = new WsManager({
        url: `${BASE_URL.replace(/^http/, 'ws')}/ws/terminal?terminalId=${terminalId}`,
        onMessage: (raw) => {
          try {
            const msg = JSON.parse(raw) as WsTerminalMessage;
            if (msg.type === 'ready') {
              setWsStatus(connectionId, 'open');
              return;
            }

            // 终端不存在或已关闭 → 必须在 handle 检查之前处理
            // 否则 Terminal 未挂载时消息被丢弃，deadTerminalsRef 不会被设置
            if (
              msg.type === 'error' &&
              (msg.code === TERMINAL_NOT_FOUND || msg.code === TERMINAL_CLOSED)
            ) {
              deadTerminalsRef.current.add(connectionId);
              ws.close();
              return;
            }

            const handle = terminalRefsMap.current.get(connectionId);
            if (!handle) return;

            if (msg.type === 'output') {
              handle.write(msg.data);
            } else if (msg.type === 'error') {
              handle.write(`\r\n\x1b[31m[Error] ${msg.message}\x1b[0m\r\n`);
              setWsStatus(connectionId, 'error');
            }
          } catch {
            // 忽略非 JSON 消息
          }
        },
        onStatus: (status) => {
          // WsManager 自动管理重连：error → connecting → open
          // 只需要把状态同步到 store，UI 根据状态显示对应颜色
          setWsStatus(connectionId, status);
        },
        onClose: () => {
          // 终端被后端销毁 → 创建新终端（而不是用旧 terminalId 重连）
          if (deadTerminalsRef.current.has(connectionId)) {
            deadTerminalsRef.current.delete(connectionId);
            handleReconnectRef.current(connectionId);
          }
        },
      });
      return ws;
    },
    [setWsStatus]
  );

  /** 重建 WebSocket 连接（终端不存在时创建新终端） */
  const handleReconnect = useCallback(
    (connectionId: string) => {
      // 关闭旧 WebSocket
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

      // openTerminal（后端会复用或创建新终端）
      openTerminal(connectionId)
        .then((terminalId) => {
          setTerminalId(connectionId, terminalId);
          const ws = createWsHandler(connectionId, terminalId);
          ws.connect();
          wsMapRef.current.set(connectionId, { ws });
        })
        .catch(() => {
          setWsStatus(connectionId, 'error');
        });
    },
    [createWsHandler, setTerminalId, setWsStatus]
  );

  handleReconnectRef.current = handleReconnect;

  // 为新 session 建立 WebSocket 连接
  useEffect(() => {
    const currentSessions = useTerminalStore.getState().sessions;

    for (const session of currentSessions) {
      if (wsMapRef.current.has(session.connectionId)) continue;

      setWsStatus(session.connectionId, 'connecting');

      openTerminal(session.connectionId)
        .then((terminalId) => {
          setTerminalId(session.connectionId, terminalId);
          const ws = createWsHandler(session.connectionId, terminalId);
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
        const msg = { type: 'input', data } as const;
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
        const msg = { type: 'resize', cols, rows } as const;
        entry.ws.send(JSON.stringify(msg));
      }
    },
    [activeId]
  );

  /** 主动关闭终端 tab */
  const handleCloseTab = useCallback(
    (connectionId: string) => {
      // 关闭 WebSocket（intentionalClose=true，不自动重连）
      const entry = wsMapRef.current.get(connectionId);
      if (entry) {
        entry.ws.close();
        wsMapRef.current.delete(connectionId);
      }
      terminalRefsMap.current.delete(connectionId);

      // 调用后端关闭终端
      const session = sessions.find((s) => s.connectionId === connectionId);
      if (session?.terminalId) {
        closeTerminal(session.terminalId).catch(() => {});
      }

      // 清除前端状态
      closeSession(connectionId);
      disconnectFromServer(connectionId).catch(() => {});
    },
    [sessions, closeSession, disconnectFromServer]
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
                  : s.wsStatus === 'closed'
                    ? styles.dotError
                    : s.wsStatus === 'connecting'
                      ? styles.dotConnecting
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
                isActive={s.connectionId === activeId}
              />
            </ErrorBoundary>

            {s.wsStatus === 'closed' && (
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
