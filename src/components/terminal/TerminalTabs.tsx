import { useEffect, useRef, useCallback } from 'react';
import { useTerminalStore } from './terminal-store';
import { openTerminal, closeTerminal } from './terminal-api';
import { useAppStore } from '../../shared/store/useAppStore';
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

/* eslint-disable no-control-regex */
/** 从终端输出中解析当前工作目录 */
function extractCwd(data: string): string | null {
  // 先清除 ANSI 转义序列（OSC、CSI 等），避免干扰正则
  const clean = data
    .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '') // CSI 序列
    .replace(/\x1b\][^\x07\x1b]*/g, '') // OSC 序列 (BEL 结尾)
    .replace(/\x1b\][^\x1b]*\x1b\\/g, ''); // OSC 序列 (ST 结尾)

  // 逐行匹配 bash/zsh 提示符: user@host:/path$ 或 user@host:~#
  const lines = clean.split('\n');
  let lastPath: string | null = null;
  for (const line of lines) {
    const match = line.match(/[\w.-]+@[\w.-]+:([^\n$#]+)[$#]/);
    if (match) {
      const path = match[1].trim();
      lastPath = path || '~';
    }
  }
  return lastPath;
}
/* eslint-enable no-control-regex */

/** 路径中间截断：/var/www/.../nocterm */
function truncatePath(path: string, maxLen = 36): string {
  if (path.length <= maxLen) return path;
  const half = Math.floor((maxLen - 3) / 2);
  return path.slice(0, half) + '...' + path.slice(-half);
}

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
  const setCwd = useTerminalStore((s) => s.setCwd);
  const wsMapRef = useRef<Map<string, SessionWs>>(new Map());
  const terminalRefsMap = useRef<Map<string, TerminalHandle>>(new Map());
  /** 标记终端已销毁的连接（收到 TERMINAL_NOT_FOUND/CLOSED 时设置） */
  const deadTerminalsRef = useRef<Set<string>>(new Set());

  const connectionIds = sessions.map((s) => s.connectionId).join(',');

  /** 关闭 Tab：通知后端销毁终端 → 关闭 WebSocket → 移除 session */
  const handleCloseTab = useCallback(
    (connectionId: string) => {
      const session = useTerminalStore
        .getState()
        .sessions.find((s) => s.connectionId === connectionId);
      const entry = wsMapRef.current.get(connectionId);

      // 通知后端销毁终端（不等返回，后台执行）
      if (session?.terminalId) {
        closeTerminal(session.terminalId).catch(() => {});
      }

      // 关闭 WebSocket
      if (entry) {
        entry.ws.close();
        wsMapRef.current.delete(connectionId);
      }
      terminalRefsMap.current.delete(connectionId);

      // 从 store 移除
      closeSession(connectionId);
    },
    [closeSession]
  );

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
              // 从输出中解析当前路径
              const cwd = extractCwd(msg.data);
              if (cwd) setCwd(connectionId, cwd);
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
    [setWsStatus, setCwd]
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

  const { sidebarCollapsed, aiPanelCollapsed, toggleSidebar, toggleAIPanel } = useAppStore();

  if (sessions.length === 0) return null;

  return (
    <div className={styles.container}>
      <div className={styles.tabBar}>
        {/* 侧栏折叠按钮 */}
        <button
          className={`${styles.panelToggle} ${!sidebarCollapsed ? styles.on : ''}`}
          title={sidebarCollapsed ? '显示连接面板' : '隐藏连接面板'}
          onClick={toggleSidebar}
        >
          <img
            className={styles.toggleIcon}
            src={sidebarCollapsed ? '/assets/toggle-left.svg' : '/assets/toggle-right.svg'}
            alt="toggle sidebar"
          />
        </button>

        {sessions.map((s) => {
          const isProd = /prod|生产/i.test(s.connectionName);
          return (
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
              {isProd && <span className={styles.tabBadge}>PROD</span>}
              <span
                className={styles.tabClose}
                title="关闭终端"
                onClick={(e) => {
                  e.stopPropagation();
                  handleCloseTab(s.connectionId);
                }}
              >
                ×
              </span>
            </div>
          );
        })}

        {/* 新建 Tab 按钮 */}
        <button className={styles.tabAdd} title="New Tab">
          <svg viewBox="0 0 24 24">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>

        <div className={styles.tabSpacer} />

        {/* AI 面板折叠按钮 */}
        <button
          className={`${styles.panelToggle} ${styles.aiToggle} ${!aiPanelCollapsed ? styles.on : ''}`}
          title={aiPanelCollapsed ? '显示 Nocterm Agent' : '隐藏 Nocterm Agent'}
          onClick={toggleAIPanel}
        >
          <img
            className={styles.toggleIcon}
            src={aiPanelCollapsed ? '/assets/toggle-right.svg' : '/assets/toggle-left.svg'}
            alt="toggle agent"
          />
        </button>
      </div>

      {/* Session Bar — 连接信息栏 */}
      <div className={styles.sessionBar}>
        <div
          className={styles.sessionPill}
          title={sessions.find((s) => s.connectionId === activeId)?.cwd || ''}
        >
          <span className={styles.sessionDot} />
          <span className={styles.sessionPath}>
            {truncatePath(sessions.find((s) => s.connectionId === activeId)?.cwd || '')}
          </span>
        </div>
        <div className={styles.sessionActions}>
          <button className={styles.sessionBtn} title="复制路径">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="9" y="9" width="11" height="11" rx="2" />
              <rect x="4" y="4" width="11" height="11" rx="2" />
            </svg>
            复制路径
          </button>
          <button className={styles.sessionBtn} title="清屏">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 6h18M8 6V4h8v2M10 11v6M14 11v6M5 6l1 14h12l1-14" />
            </svg>
            清屏
          </button>
        </div>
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
