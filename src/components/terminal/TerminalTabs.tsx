import { useEffect, useRef, useCallback, useState, type WheelEvent } from 'react';
import { useTerminalStore } from './terminal-store';
import { openTerminal, closeTerminal } from './terminal-api';
import {
  closeLocalTerminal,
  isLocalTerminalAvailable,
  onLocalTerminalExit,
  onLocalTerminalOutput,
  openLocalTerminal,
  resizeLocalTerminal,
  writeLocalTerminal,
} from './local-terminal-api';
import { useAppStore } from '../../shared/store/useAppStore';
import { useConnectionStore } from '../connection/connection-store';
import { BASE_URL } from '../../shared/api/http-client';
import { WsManager } from '../../shared/api/ws-manager';
import ErrorBoundary from '../../shared/components/ErrorBoundary';
import Terminal from './Terminal';
import type { TerminalHandle } from './Terminal';
import type { TerminalError, WsTerminalMessage } from './terminal-types';
import { appendOutputBuffer, clearOutputBuffer, readOutputBuffer } from './terminal-output-buffer';
import styles from './TerminalTabs.module.css';

const CWD_PARSE_DELAY_MS = 150;
const CWD_PARSE_BUFFER_LIMIT = 8192;
const PRIMARY_LOCAL_CONNECTION_ID = 'local:default';
const EXTRA_LOCAL_CONNECTION_ID_PREFIX = 'local:extra:';

/* eslint-disable no-control-regex */
/** 从终端输出中解析当前工作目录 */
function extractCwd(data: string): string | null {
  const osc7Matches = [...data.matchAll(/\x1b]7;file:\/\/[^/]*(\/[^\x07\x1b]*)/g)];
  const lastOsc7 = osc7Matches[osc7Matches.length - 1];
  if (lastOsc7?.[1]) {
    try {
      return decodeURIComponent(lastOsc7[1]);
    } catch {
      return lastOsc7[1];
    }
  }

  // 先清除 ANSI 转义序列（OSC、CSI 等），避免干扰正则
  const clean = data
    .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '') // CSI 序列
    .replace(/\x1b\][^\x07\x1b]*/g, '') // OSC 序列 (BEL 结尾)
    .replace(/\x1b\][^\x1b]*\x1b\\/g, ''); // OSC 序列 (ST 结尾)

  // 逐行匹配 bash/zsh 提示符: user@host:/path$ 或 user@host:~#
  const lines = clean.split('\n');
  let lastPath: string | null = null;
  for (const line of lines) {
    const remotePrompt = line.match(/[\w.-]+@[\w.-]+:([^\r\n$#]+)[$#]/);
    if (remotePrompt) {
      const path = remotePrompt[1].trim();
      lastPath = path || '~';
      continue;
    }

    // 常见本地 zsh/oh-my-zsh 提示符: ➜  ~ 或 ➜  project git:(main)
    const zshPrompt = line.match(/(?:^|\r)\s*(?:➜|❯|❱|>)\s+([~./][^\r\n$#%]*)/);
    if (zshPrompt) {
      const path = zshPrompt[1].replace(/\s+git:\(.+$/, '').trim();
      lastPath = path || '~';
    }
  }
  return lastPath;
}
/* eslint-enable no-control-regex */

interface SessionWs {
  ws: WsManager;
}

type OpenToken = symbol;

/** 终端 Tab 容器，管理多 Tab 切换和 WebSocket 分发 */
function TerminalTabs() {
  const sessions = useTerminalStore((s) => s.sessions);
  const activeId = useTerminalStore((s) => s.activeId);
  const setActive = useTerminalStore((s) => s.setActive);
  const closeSession = useTerminalStore((s) => s.closeSession);
  const openLocalSession = useTerminalStore((s) => s.openLocalSession);
  const setTerminalId = useTerminalStore((s) => s.setTerminalId);
  const setWsStatus = useTerminalStore((s) => s.setWsStatus);
  const setCwd = useTerminalStore((s) => s.setCwd);
  const disconnectFromServer = useConnectionStore((s) => s.disconnectFromServer);
  const mountedRef = useRef(false);
  const wsMapRef = useRef<Map<string, SessionWs>>(new Map());
  const terminalRefsMap = useRef<Map<string, TerminalHandle>>(new Map());
  const pendingOpenRef = useRef<Map<string, OpenToken>>(new Map());
  const cwdBuffersRef = useRef<Map<string, string>>(new Map());
  const cwdTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const replayedOutputRef = useRef<Set<string>>(new Set());
  const [localTerminalEventsReady, setLocalTerminalEventsReady] = useState(
    !isLocalTerminalAvailable()
  );

  const connectionIds = sessions.map((s) => s.connectionId).join(',');
  const primaryLocalSession = sessions.find((s) => s.connectionId === PRIMARY_LOCAL_CONNECTION_ID);
  const tabSessions = sessions.filter((s) => s.connectionId !== PRIMARY_LOCAL_CONNECTION_ID);

  /** 关闭 Tab：关闭终端、断开 SSH 连接、移除前端 session */
  const handleCloseTab = useCallback(
    (connectionId: string) => {
      const session = useTerminalStore
        .getState()
        .sessions.find((s) => s.connectionId === connectionId);
      const entry = wsMapRef.current.get(connectionId);

      if (session?.kind === 'local' && session.terminalId) {
        closeLocalTerminal(session.terminalId).catch(() => {});
      } else if (session?.terminalId) {
        closeTerminal(session.terminalId).catch(() => {});
      }
      if (session?.kind !== 'local') {
        disconnectFromServer(connectionId).catch(() => {});
      }

      if (entry) {
        entry.ws.close();
        wsMapRef.current.delete(connectionId);
      }
      pendingOpenRef.current.delete(connectionId);
      terminalRefsMap.current.delete(connectionId);
      replayedOutputRef.current.delete(connectionId);
      clearOutputBuffer(connectionId);
      cwdBuffersRef.current.delete(connectionId);
      const cwdTimer = cwdTimersRef.current.get(connectionId);
      if (cwdTimer) {
        clearTimeout(cwdTimer);
        cwdTimersRef.current.delete(connectionId);
      }

      closeSession(connectionId);
    },
    [closeSession, disconnectFromServer]
  );

  const clearPendingOpen = useCallback((connectionId: string, token: OpenToken) => {
    if (pendingOpenRef.current.get(connectionId) === token) {
      pendingOpenRef.current.delete(connectionId);
    }
  }, []);

  const isOpenCurrent = useCallback((connectionId: string, token: OpenToken) => {
    return pendingOpenRef.current.get(connectionId) === token;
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

  const writeTerminalError = useCallback(
    (connectionId: string, msg: TerminalError) => {
      const handle = terminalRefsMap.current.get(connectionId);
      handle?.write(`\r\n\x1b[31m[错误] ${msg.message}\x1b[0m\r\n`);
      setWsStatus(connectionId, 'error');
    },
    [setWsStatus]
  );

  /** 创建 WsManager，统一消息处理逻辑 */
  const createWsHandler = useCallback(
    (connectionId: string, terminalId: string) => {
      const ws = new WsManager({
        url: `${BASE_URL.replace(/^http/, 'ws')}/ws/terminal?terminalId=${terminalId}`,
        maxRetries: 0,
        onMessage: (raw) => {
          try {
            const msg = JSON.parse(raw) as WsTerminalMessage;
            if (msg.type === 'ready') {
              setWsStatus(connectionId, 'open');
              return;
            }

            if (msg.type === 'error') {
              writeTerminalError(connectionId, msg);
              return;
            }

            const handle = terminalRefsMap.current.get(connectionId);
            if (!handle) return;

            if (msg.type === 'output') {
              appendOutputBuffer(connectionId, msg.data);
              handle.write(msg.data);
              scheduleCwdParse(connectionId, msg.data);
            }
          } catch {
            // 忽略非 JSON 消息
          }
        },
        onStatus: (status) => {
          setWsStatus(connectionId, status);
        },
      });
      return ws;
    },
    [setWsStatus, scheduleCwdParse, writeTerminalError]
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
      pendingOpenRef.current.delete(connectionId);

      const session = useTerminalStore
        .getState()
        .sessions.find((s) => s.connectionId === connectionId);
      if (!session) return;

      if (session.kind === 'local' && !localTerminalEventsReady) {
        setWsStatus(connectionId, 'connecting');
        return;
      }

      setWsStatus(connectionId, 'connecting');
      const token = Symbol(connectionId);
      pendingOpenRef.current.set(connectionId, token);

      if (session.kind === 'local') {
        if (!isLocalTerminalAvailable()) {
          clearPendingOpen(connectionId, token);
          setWsStatus(connectionId, 'error');
          return;
        }

        openLocalTerminal(session.cols, session.rows)
          .then((terminalId) => {
            if (!mountedRef.current || !isOpenCurrent(connectionId, token)) {
              closeLocalTerminal(terminalId).catch(() => {});
              clearPendingOpen(connectionId, token);
              return;
            }
            clearPendingOpen(connectionId, token);
            setTerminalId(connectionId, terminalId);
          })
          .catch(() => {
            clearPendingOpen(connectionId, token);
            setWsStatus(connectionId, 'error');
          });
        return;
      }

      // openTerminal（后端会复用或创建新终端）
      openTerminal(connectionId)
        .then((terminalId) => {
          if (!mountedRef.current || !isOpenCurrent(connectionId, token)) {
            clearPendingOpen(connectionId, token);
            return;
          }
          clearPendingOpen(connectionId, token);
          setTerminalId(connectionId, terminalId);
          const ws = createWsHandler(connectionId, terminalId);
          ws.connect();
          wsMapRef.current.set(connectionId, { ws });
        })
        .catch(() => {
          clearPendingOpen(connectionId, token);
          setWsStatus(connectionId, 'error');
        });
    },
    [
      clearPendingOpen,
      createWsHandler,
      isOpenCurrent,
      localTerminalEventsReady,
      setTerminalId,
      setWsStatus,
    ]
  );

  // 组件卸载时清理所有连接
  useEffect(() => {
    mountedRef.current = true;
    const wsMap = wsMapRef.current;
    const cwdTimers = cwdTimersRef.current;
    const cwdBuffers = cwdBuffersRef.current;
    return () => {
      mountedRef.current = false;
      for (const session of useTerminalStore.getState().sessions) {
        if (session.kind === 'local' && session.terminalId) {
          closeLocalTerminal(session.terminalId).catch(() => {});
        }
      }
      for (const [, entry] of wsMap) {
        entry.ws.close();
      }
      wsMap.clear();
      for (const [, timer] of cwdTimers) {
        clearTimeout(timer);
      }
      cwdTimers.clear();
      cwdBuffers.clear();
    };
  }, []);

  // 为新 session 建立 WebSocket 连接
  useEffect(() => {
    const currentSessions = useTerminalStore.getState().sessions;

    for (const session of currentSessions) {
      if (session.kind === 'local') {
        if (!localTerminalEventsReady) continue;
        if (session.terminalId || pendingOpenRef.current.has(session.connectionId)) continue;

        setWsStatus(session.connectionId, 'connecting');
        const token = Symbol(session.connectionId);
        pendingOpenRef.current.set(session.connectionId, token);

        if (!isLocalTerminalAvailable()) {
          clearPendingOpen(session.connectionId, token);
          setWsStatus(session.connectionId, 'error');
          continue;
        }

        openLocalTerminal(session.cols, session.rows)
          .then((terminalId) => {
            if (!mountedRef.current || !isOpenCurrent(session.connectionId, token)) {
              closeLocalTerminal(terminalId).catch(() => {});
              clearPendingOpen(session.connectionId, token);
              return;
            }
            clearPendingOpen(session.connectionId, token);
            setTerminalId(session.connectionId, terminalId);
          })
          .catch(() => {
            clearPendingOpen(session.connectionId, token);
            setWsStatus(session.connectionId, 'error');
          });
        continue;
      }

      if (wsMapRef.current.has(session.connectionId)) continue;
      if (pendingOpenRef.current.has(session.connectionId)) continue;

      setWsStatus(session.connectionId, 'connecting');
      const token = Symbol(session.connectionId);
      pendingOpenRef.current.set(session.connectionId, token);

      openTerminal(session.connectionId)
        .then((terminalId) => {
          if (!mountedRef.current || !isOpenCurrent(session.connectionId, token)) {
            clearPendingOpen(session.connectionId, token);
            return;
          }
          clearPendingOpen(session.connectionId, token);
          setTerminalId(session.connectionId, terminalId);
          const ws = createWsHandler(session.connectionId, terminalId);
          ws.connect();
          wsMapRef.current.set(session.connectionId, { ws });
        })
        .catch(() => {
          clearPendingOpen(session.connectionId, token);
          setWsStatus(session.connectionId, 'error');
        });
    }

    // 清理已移除的 session
    for (const [connId, entry] of wsMapRef.current) {
      if (!currentSessions.find((s) => s.connectionId === connId)) {
        entry.ws.close();
        wsMapRef.current.delete(connId);
        pendingOpenRef.current.delete(connId);
        terminalRefsMap.current.delete(connId);
        replayedOutputRef.current.delete(connId);
        clearOutputBuffer(connId);
        cwdBuffersRef.current.delete(connId);
        const cwdTimer = cwdTimersRef.current.get(connId);
        if (cwdTimer) {
          clearTimeout(cwdTimer);
          cwdTimersRef.current.delete(connId);
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectionIds, localTerminalEventsReady]);

  useEffect(() => {
    if (!isLocalTerminalAvailable()) return;

    let disposed = false;
    let unlistenOutput: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;

    const outputListener = onLocalTerminalOutput(({ terminalId, data }) => {
      const session = useTerminalStore
        .getState()
        .sessions.find((s) => s.kind === 'local' && s.terminalId === terminalId);
      if (!session) return;

      if (session.wsStatus !== 'open') {
        setWsStatus(session.connectionId, 'open');
      }
      appendOutputBuffer(session.connectionId, data);
      terminalRefsMap.current.get(session.connectionId)?.write(data);
      scheduleCwdParse(session.connectionId, data);
    }).then((unlisten) => {
      if (disposed) {
        unlisten();
        return;
      }
      unlistenOutput = unlisten;
    });

    const exitListener = onLocalTerminalExit(({ terminalId }) => {
      const session = useTerminalStore
        .getState()
        .sessions.find((s) => s.kind === 'local' && s.terminalId === terminalId);
      if (!session) return;

      setWsStatus(session.connectionId, 'closed');
      terminalRefsMap.current
        .get(session.connectionId)
        ?.write('\r\n\x1b[33m[本地终端已退出]\x1b[0m\r\n');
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
  }, [scheduleCwdParse, setWsStatus]);

  // Terminal ref 回调
  const handleTerminalRef = useCallback((connectionId: string, handle: TerminalHandle | null) => {
    if (handle) {
      terminalRefsMap.current.set(connectionId, handle);
      if (!replayedOutputRef.current.has(connectionId)) {
        replayedOutputRef.current.add(connectionId);
        const buffered = readOutputBuffer(connectionId);
        if (buffered) {
          window.setTimeout(() => handle.write(buffered), 0);
        }
      }
    } else {
      terminalRefsMap.current.delete(connectionId);
    }
  }, []);

  const handleSend = useCallback(
    (connectionId: string, data: string) => {
      const session = useTerminalStore
        .getState()
        .sessions.find((s) => s.connectionId === connectionId);
      if (session?.kind === 'local') {
        if (session.terminalId && session.wsStatus !== 'closed' && session.wsStatus !== 'error') {
          writeLocalTerminal(session.terminalId, data).catch(() => {
            setWsStatus(connectionId, 'error');
          });
        }
        return;
      }

      const entry = wsMapRef.current.get(connectionId);
      if (entry?.ws.isConnected) {
        const msg = { type: 'input', data } as const;
        entry.ws.send(JSON.stringify(msg));
      }
    },
    [setWsStatus]
  );

  const handleResize = useCallback(
    (connectionId: string, cols: number, rows: number) => {
      const session = useTerminalStore
        .getState()
        .sessions.find((s) => s.connectionId === connectionId);
      if (session?.kind === 'local') {
        if (session.terminalId && session.wsStatus !== 'closed' && session.wsStatus !== 'error') {
          resizeLocalTerminal(session.terminalId, cols, rows).catch(() => {
            setWsStatus(connectionId, 'error');
          });
        }
        return;
      }

      const entry = wsMapRef.current.get(connectionId);
      if (entry?.ws.isConnected) {
        const msg = { type: 'resize', cols, rows } as const;
        entry.ws.send(JSON.stringify(msg));
      }
    },
    [setWsStatus]
  );

  const createLocalTerminalSession = useCallback(() => {
    const localCount = useTerminalStore
      .getState()
      .sessions.filter((s) => s.kind === 'local').length;
    const connectionId = `${EXTRA_LOCAL_CONNECTION_ID_PREFIX}${Date.now()}`;
    const connectionName = localCount === 0 ? '本地终端' : `本地终端 ${localCount + 1}`;
    openLocalSession(connectionId, connectionName);
  }, [openLocalSession]);

  const handleOpenLocalTerminal = useCallback(() => {
    const primaryLocalSession = useTerminalStore
      .getState()
      .sessions.find((s) => s.connectionId === PRIMARY_LOCAL_CONNECTION_ID);
    if (primaryLocalSession) {
      setActive(primaryLocalSession.connectionId);
      return;
    }

    openLocalSession(PRIMARY_LOCAL_CONNECTION_ID, '本地终端');
  }, [openLocalSession, setActive]);

  const handleTabWheel = useCallback((event: WheelEvent<HTMLDivElement>) => {
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    event.currentTarget.scrollLeft += event.deltaY;
    event.preventDefault();
  }, []);

  const { sidebarCollapsed, aiPanelCollapsed, toggleSidebar, toggleAIPanel } = useAppStore();

  return (
    <div className={styles.container}>
      <div className={styles.tabBar}>
        {/* 侧栏折叠按钮 */}
        <button
          className={`${styles.panelToggle} ${!sidebarCollapsed ? styles.on : ''}`}
          title={sidebarCollapsed ? '显示连接面板' : '隐藏连接面板'}
          onClick={toggleSidebar}
        >
          <span
            className={`${styles.toggleIcon} ${
              sidebarCollapsed ? styles.toggleIconLeft : styles.toggleIconRight
            }`}
            aria-hidden="true"
          />
        </button>

        <div
          className={styles.remoteTabViewport}
          data-no-window-drag="true"
          onWheel={handleTabWheel}
        >
          <div className={styles.remoteTabTrack}>
            <button
              className={`${styles.localTerminalButton} ${
                activeId === PRIMARY_LOCAL_CONNECTION_ID ? styles.localTerminalActive : ''
              }`}
              title={primaryLocalSession ? '切换本地终端' : '打开本地终端'}
              data-no-window-drag="true"
              onClick={handleOpenLocalTerminal}
            >
              {primaryLocalSession && (
                <span
                  className={`${styles.tabDot} ${
                    primaryLocalSession.wsStatus === 'open'
                      ? styles.dotConnected
                      : primaryLocalSession.wsStatus === 'closed' ||
                          primaryLocalSession.wsStatus === 'error'
                        ? styles.dotError
                        : primaryLocalSession.wsStatus === 'connecting'
                          ? styles.dotConnecting
                          : ''
                  }`}
                />
              )}
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <polyline points="4 17 10 11 4 5" />
                <line x1="12" y1="19" x2="20" y2="19" />
              </svg>
              <span>{primaryLocalSession ? '本地终端' : '打开本地终端'}</span>
              {primaryLocalSession && (
                <span
                  className={styles.tabClose}
                  title="关闭本地终端"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCloseTab(primaryLocalSession.connectionId);
                  }}
                >
                  ×
                </span>
              )}
            </button>
            {tabSessions.map((s) => {
              const isProd = s.kind !== 'local' && /prod|生产/i.test(s.connectionName);
              return (
                <div
                  key={s.connectionId}
                  className={`${styles.tab} ${s.connectionId === activeId ? styles.active : ''}`}
                  data-no-window-drag="true"
                  onClick={() => setActive(s.connectionId)}
                >
                  <span
                    className={`${styles.tabDot} ${
                      s.wsStatus === 'open'
                        ? styles.dotConnected
                        : s.wsStatus === 'closed' || s.wsStatus === 'error'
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
            {sessions.length > 0 && (
              <button
                className={styles.newLocalTabButton}
                title="新建本地终端"
                data-no-window-drag="true"
                onClick={createLocalTerminalSession}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </button>
            )}
          </div>
        </div>

        {/* AI 面板折叠按钮 */}
        <button
          className={`${styles.panelToggle} ${styles.aiToggle} ${!aiPanelCollapsed ? styles.on : ''}`}
          title={aiPanelCollapsed ? '显示 Nocterm Agent' : '隐藏 Nocterm Agent'}
          onClick={toggleAIPanel}
        >
          <span
            className={`${styles.toggleIcon} ${
              aiPanelCollapsed ? styles.toggleIconRight : styles.toggleIconLeft
            }`}
            aria-hidden="true"
          />
        </button>
      </div>

      <div className={styles.terminalArea}>
        {sessions.length === 0 ? (
          <div className={styles.emptyState}>
            <svg
              className={styles.emptyIcon}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <rect x="2" y="3" width="20" height="18" rx="2" />
              <polyline points="6 9 10 13 6 17" />
              <line x1="14" y1="17" x2="18" y2="17" />
            </svg>
            <div className={styles.emptyTitle}>暂无终端</div>
            <div className={styles.emptyDesc}>从左侧连接远程服务器，或打开本地终端开始会话。</div>
          </div>
        ) : (
          sessions.map((s) => (
            <div
              key={s.connectionId}
              className={`${styles.terminalWrapper} ${s.connectionId === activeId ? '' : styles.hidden}`}
            >
              <ErrorBoundary
                fallback={
                  <div className={styles.errorFallback}>
                    <span className={styles.errorIcon}>⚠</span>
                    <span>终端异常</span>
                    <button
                      className={styles.reconnectBtn}
                      onClick={() => handleReconnect(s.connectionId)}
                    >
                      重新连接
                    </button>
                  </div>
                }
              >
                <Terminal
                  ref={(handle) => handleTerminalRef(s.connectionId, handle)}
                  session={s}
                  onSend={(data) => handleSend(s.connectionId, data)}
                  onResize={(cols, rows) => handleResize(s.connectionId, cols, rows)}
                  isActive={s.connectionId === activeId}
                />
              </ErrorBoundary>

              {s.kind !== 'local' && (s.wsStatus === 'closed' || s.wsStatus === 'error') && (
                <div className={styles.disconnectBanner}>
                  <span className={styles.disconnectText}>连接已断开</span>
                  <button
                    className={styles.reconnectBtn}
                    onClick={() => handleReconnect(s.connectionId)}
                  >
                    重新连接
                  </button>
                </div>
              )}

              {s.kind === 'local' && (s.wsStatus === 'closed' || s.wsStatus === 'error') && (
                <div className={styles.disconnectBanner}>
                  <span className={styles.disconnectText}>
                    {s.wsStatus === 'error' ? '本地终端启动失败' : '本地终端已退出'}
                  </span>
                  <button
                    className={styles.reconnectBtn}
                    onClick={() => handleReconnect(s.connectionId)}
                  >
                    重新打开
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export default TerminalTabs;
