import { useEffect, useRef, useCallback, useState, type WheelEvent } from 'react';
import { useTerminalStore } from './terminal-store';
import {
  isLocalTerminalAvailable,
  onLocalTerminalExit,
  onLocalTerminalOutput,
  resizeLocalTerminal,
  writeLocalTerminal,
} from './local-terminal-api';
import {
  onTauriSshTerminalExit,
  onTauriSshTerminalOutput,
  resizeTauriSshTerminal,
  writeTauriSshTerminal,
} from './tauri-ssh-terminal-api';
import { useAppStore } from '../../shared/store/useAppStore';
import { useConnectionStore } from '../connection/connection-store';
import ErrorBoundary from '../../shared/components/ErrorBoundary';
import Terminal from './Terminal';
import type { TerminalHandle } from './Terminal';
import type { TerminalAppendOutputEvent, TerminalSession } from './terminal-types';
import { appendOutputBuffer, clearOutputBuffer, readOutputBuffer } from './terminal-output-buffer';
import { isTerminalOutputSilent } from './terminal-output-visibility';
import {
  resolveTerminalSessionProvider,
  type OpenTerminalSessionResult,
} from './terminal-session-provider';
import { probeRemoteTerminalEnvironment } from './terminal-environment-probe';
import {
  emitTerminalExit,
  emitTerminalOutput,
  TERMINAL_APPEND_OUTPUT_EVENT,
} from './terminal-ui-events';
import styles from './TerminalTabs.module.css';

const CWD_PARSE_DELAY_MS = 150;
const CWD_PARSE_BUFFER_LIMIT = 8192;
const REMOTE_ENV_PROBE_DELAY_MS = 800;
const PRIMARY_LOCAL_CONNECTION_ID = 'local:default';
const EXTRA_LOCAL_CONNECTION_ID_PREFIX = 'local:extra:';

function isTauriSshSession(
  session: ReturnType<typeof useTerminalStore.getState>['sessions'][number] | undefined
): boolean {
  return session?.kind === 'remote';
}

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

type OpenToken = symbol;

interface SshDisconnectMessage {
  title: string;
  detail?: string;
  canReconnect: boolean;
}

function resolveSshDisconnectMessage(
  output: string,
  status: 'closed' | 'error'
): SshDisconnectMessage {
  const text = output.toLowerCase();

  if (text.includes('permission denied (publickey)')) {
    return {
      title: '认证失败',
      detail: 'Permission denied (publickey)',
      canReconnect: false,
    };
  }
  if (text.includes('permission denied')) {
    return {
      title: '认证失败',
      detail: '请查看终端输出。',
      canReconnect: false,
    };
  }
  if (text.includes('no route to host') || text.includes('network is unreachable')) {
    return {
      title: '网络不可达',
      detail: '请检查网络、VPN 和安全组。',
      canReconnect: false,
    };
  }
  if (text.includes('connection timed out') || text.includes('operation timed out')) {
    return {
      title: '连接超时',
      detail: '请检查地址、端口和防火墙。',
      canReconnect: true,
    };
  }
  if (text.includes('connection refused')) {
    return {
      title: '服务器拒绝连接',
      detail: '请确认 SSH 服务和端口配置。',
      canReconnect: false,
    };
  }
  if (text.includes('host key verification failed')) {
    return {
      title: '主机密钥校验失败',
      detail: '请检查 known_hosts 主机指纹。',
      canReconnect: false,
    };
  }
  if (text.includes('private key') || text.includes('identity file')) {
    return {
      title: '密钥不可用',
      detail: '请检查私钥路径、权限和格式。',
      canReconnect: false,
    };
  }

  return {
    title: status === 'error' ? '连接失败' : '连接已断开',
    detail: status === 'error' ? '请查看终端输出后重试。' : '按 Enter 重新连接。',
    canReconnect: status === 'closed',
  };
}

function formatSshDisconnectMessage(message: SshDisconnectMessage): string {
  const lines = [`\r\n\x1b[33m[SSH] ${message.title}\x1b[0m`];
  if (message.detail) {
    lines.push(`\r\n\x1b[90m[SSH] ${message.detail}\x1b[0m`);
  }
  return `${lines.join('')}\r\n`;
}

interface TerminalTabsProps {
  /** 当前终端工作区是否可见。隐藏时保持会话挂载但暂停输入和 resize。 */
  isVisible?: boolean;
}

/** 终端 Tab 容器，管理多 Tab 切换和输入分发 */
function TerminalTabs({ isVisible = true }: TerminalTabsProps) {
  const sessions = useTerminalStore((s) => s.sessions);
  const activeId = useTerminalStore((s) => s.activeId);
  const setActive = useTerminalStore((s) => s.setActive);
  const closeSession = useTerminalStore((s) => s.closeSession);
  const openLocalSession = useTerminalStore((s) => s.openLocalSession);
  const setTerminalId = useTerminalStore((s) => s.setTerminalId);
  const setEnvironment = useTerminalStore((s) => s.setEnvironment);
  const setWsStatus = useTerminalStore((s) => s.setWsStatus);
  const setCwd = useTerminalStore((s) => s.setCwd);
  const disconnectFromServer = useConnectionStore((s) => s.disconnectFromServer);
  const markConnectionDisconnected = useConnectionStore((s) => s.markConnectionDisconnected);
  const setConnectionLastError = useConnectionStore((s) => s.setConnectionLastError);
  const clearConnectionLastError = useConnectionStore((s) => s.clearConnectionLastError);
  const mountedRef = useRef(false);
  const terminalRefsMap = useRef<Map<string, TerminalHandle>>(new Map());
  const pendingOpenRef = useRef<Map<string, OpenToken>>(new Map());
  const cwdBuffersRef = useRef<Map<string, string>>(new Map());
  const cwdTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const remoteProbeTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const remoteProbeStartedRef = useRef<Set<string>>(new Set());
  const remoteProbeRunningRef = useRef<Set<string>>(new Set());
  const remoteProbeInputQueuesRef = useRef<Map<string, string[]>>(new Map());
  const replayedOutputRef = useRef<Set<string>>(new Set());
  const [localTerminalEventsReady, setLocalTerminalEventsReady] = useState(
    !isLocalTerminalAvailable()
  );
  const [tauriSshTerminalEventsReady, setTauriSshTerminalEventsReady] = useState(false);

  const connectionIds = sessions.map((s) => s.connectionId).join(',');
  const primaryLocalSession = sessions.find((s) => s.connectionId === PRIMARY_LOCAL_CONNECTION_ID);
  const tabSessions = sessions.filter((s) => s.connectionId !== PRIMARY_LOCAL_CONNECTION_ID);

  /** 关闭 Tab：关闭终端、断开 SSH 连接、移除前端 session */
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

      pendingOpenRef.current.delete(connectionId);
      terminalRefsMap.current.delete(connectionId);
      replayedOutputRef.current.delete(connectionId);
      clearOutputBuffer(connectionId);
      cwdBuffersRef.current.delete(connectionId);
      remoteProbeStartedRef.current.delete(connectionId);
      remoteProbeRunningRef.current.delete(connectionId);
      remoteProbeInputQueuesRef.current.delete(connectionId);
      const remoteProbeTimer = remoteProbeTimersRef.current.get(connectionId);
      if (remoteProbeTimer) {
        clearTimeout(remoteProbeTimer);
        remoteProbeTimersRef.current.delete(connectionId);
      }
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

  const writeConnectionOpenError = useCallback(
    (connectionId: string, err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      const data = `\r\n\x1b[31m[连接失败] ${message}\x1b[0m\r\n`;
      appendOutputBuffer(connectionId, data);
      const handle = terminalRefsMap.current.get(connectionId);
      handle?.write(data);
      setWsStatus(connectionId, 'error');
      setConnectionLastError(connectionId, message);
    },
    [setConnectionLastError, setWsStatus]
  );

  const flushRemoteProbeQueuedInput = useCallback(
    (connectionId: string, terminalId: string) => {
      const queuedInput = remoteProbeInputQueuesRef.current.get(connectionId);
      remoteProbeInputQueuesRef.current.delete(connectionId);
      if (!queuedInput?.length) return;

      for (const data of queuedInput) {
        writeTauriSshTerminal(terminalId, data).catch(() => {
          setWsStatus(connectionId, 'error');
        });
      }
    },
    [setWsStatus]
  );

  const startRemoteEnvironmentProbe = useCallback(
    (session: TerminalSession, terminalId: string) => {
      if (session.kind !== 'remote' || session.executionTarget !== 'remote_terminal') return;

      remoteProbeRunningRef.current.add(session.connectionId);
      probeRemoteTerminalEnvironment({
        connectionId: session.connectionId,
        terminalId,
        executionTarget: session.executionTarget,
      })
        .then((environment) => {
          if (!mountedRef.current) return;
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
          remoteProbeRunningRef.current.delete(session.connectionId);
          const current = useTerminalStore
            .getState()
            .sessions.find((item) => item.connectionId === session.connectionId);
          if (current?.terminalId === terminalId && current.wsStatus !== 'closed') {
            flushRemoteProbeQueuedInput(session.connectionId, terminalId);
          } else {
            remoteProbeInputQueuesRef.current.delete(session.connectionId);
          }
        });
    },
    [flushRemoteProbeQueuedInput, setCwd, setEnvironment]
  );

  const scheduleRemoteEnvironmentProbe = useCallback(
    (session: TerminalSession, terminalId: string) => {
      if (session.kind !== 'remote' || session.executionTarget !== 'remote_terminal') return;
      if (remoteProbeStartedRef.current.has(session.connectionId)) return;
      if (remoteProbeTimersRef.current.has(session.connectionId)) return;

      const timer = window.setTimeout(() => {
        remoteProbeTimersRef.current.delete(session.connectionId);
        const current = useTerminalStore
          .getState()
          .sessions.find((item) => item.connectionId === session.connectionId);
        if (!current || current.terminalId !== terminalId || current.wsStatus !== 'open') {
          return;
        }
        remoteProbeStartedRef.current.add(session.connectionId);
        startRemoteEnvironmentProbe(current, terminalId);
      }, REMOTE_ENV_PROBE_DELAY_MS);

      remoteProbeTimersRef.current.set(session.connectionId, timer);
    },
    [startRemoteEnvironmentProbe]
  );

  const handleTerminalOpenResult = useCallback(
    (session: TerminalSession, result: OpenTerminalSessionResult) => {
      setTerminalId(session.connectionId, result.terminalId);
      if (result.environment) {
        setEnvironment(session.connectionId, result.environment);
      }
      if (session.kind === 'remote') {
        setWsStatus(session.connectionId, 'open');
      }
    },
    [setEnvironment, setTerminalId, setWsStatus]
  );

  /** 重建终端连接（终端不存在时创建新终端） */
  const handleReconnect = useCallback(
    (connectionId: string) => {
      pendingOpenRef.current.delete(connectionId);
      remoteProbeStartedRef.current.delete(connectionId);
      remoteProbeRunningRef.current.delete(connectionId);
      remoteProbeInputQueuesRef.current.delete(connectionId);
      const remoteProbeTimer = remoteProbeTimersRef.current.get(connectionId);
      if (remoteProbeTimer) {
        clearTimeout(remoteProbeTimer);
        remoteProbeTimersRef.current.delete(connectionId);
      }

      const session = useTerminalStore
        .getState()
        .sessions.find((s) => s.connectionId === connectionId);
      if (!session) return;

      if (session.kind === 'local' && !localTerminalEventsReady) {
        setWsStatus(connectionId, 'connecting');
        return;
      }

      if (session.kind === 'remote' && !tauriSshTerminalEventsReady) {
        setWsStatus(connectionId, 'connecting');
        return;
      }

      if (session.kind === 'remote') {
        clearConnectionLastError(connectionId);
      }
      setWsStatus(connectionId, 'connecting');
      const token = Symbol(connectionId);
      pendingOpenRef.current.set(connectionId, token);

      if (session.kind === 'local') {
        const provider = resolveTerminalSessionProvider(session.kind);
        if (!provider.isAvailable()) {
          clearPendingOpen(connectionId, token);
          setWsStatus(connectionId, 'error');
          return;
        }

        provider
          .open({
            connectionId: session.connectionId,
            cols: session.cols,
            rows: session.rows,
          })
          .then((result) => {
            if (!mountedRef.current || !isOpenCurrent(connectionId, token)) {
              provider.close(result.terminalId).catch(() => {});
              clearPendingOpen(connectionId, token);
              return;
            }
            clearPendingOpen(connectionId, token);
            handleTerminalOpenResult(session, result);
          })
          .catch((err: unknown) => {
            clearPendingOpen(connectionId, token);
            writeConnectionOpenError(connectionId, err);
          });
        return;
      }

      const provider = resolveTerminalSessionProvider(session.kind);
      provider
        .open({
          connectionId,
          cols: session.cols,
          rows: session.rows,
        })
        .then((result) => {
          if (!mountedRef.current || !isOpenCurrent(connectionId, token)) {
            provider.close(result.terminalId).catch(() => {});
            clearPendingOpen(connectionId, token);
            return;
          }
          clearPendingOpen(connectionId, token);
          handleTerminalOpenResult(session, result);
        })
        .catch((err: unknown) => {
          clearPendingOpen(connectionId, token);
          writeConnectionOpenError(connectionId, err);
        });
    },
    [
      clearPendingOpen,
      clearConnectionLastError,
      isOpenCurrent,
      localTerminalEventsReady,
      handleTerminalOpenResult,
      setWsStatus,
      tauriSshTerminalEventsReady,
      writeConnectionOpenError,
    ]
  );

  // 组件卸载时清理所有连接
  useEffect(() => {
    mountedRef.current = true;
    const cwdTimers = cwdTimersRef.current;
    const cwdBuffers = cwdBuffersRef.current;
    const remoteProbeTimers = remoteProbeTimersRef.current;
    const remoteProbeStarted = remoteProbeStartedRef.current;
    const remoteProbeRunning = remoteProbeRunningRef.current;
    const remoteProbeInputQueues = remoteProbeInputQueuesRef.current;
    return () => {
      mountedRef.current = false;
      for (const session of useTerminalStore.getState().sessions) {
        if (session.terminalId) {
          resolveTerminalSessionProvider(session.kind)
            .close(session.terminalId)
            .catch(() => {});
        }
        clearOutputBuffer(session.connectionId);
      }
      for (const [, timer] of cwdTimers) {
        clearTimeout(timer);
      }
      cwdTimers.clear();
      cwdBuffers.clear();
      for (const [, timer] of remoteProbeTimers) {
        clearTimeout(timer);
      }
      remoteProbeTimers.clear();
      remoteProbeStarted.clear();
      remoteProbeRunning.clear();
      remoteProbeInputQueues.clear();
    };
  }, []);

  // 为新 session 建立终端连接
  useEffect(() => {
    const currentSessions = useTerminalStore.getState().sessions;

    for (const session of currentSessions) {
      if (session.kind === 'local') {
        if (!localTerminalEventsReady) continue;
        if (session.terminalId || pendingOpenRef.current.has(session.connectionId)) continue;

        setWsStatus(session.connectionId, 'connecting');
        const token = Symbol(session.connectionId);
        pendingOpenRef.current.set(session.connectionId, token);

        const provider = resolveTerminalSessionProvider(session.kind);
        if (!provider.isAvailable()) {
          clearPendingOpen(session.connectionId, token);
          setWsStatus(session.connectionId, 'error');
          continue;
        }

        provider
          .open({
            connectionId: session.connectionId,
            cols: session.cols,
            rows: session.rows,
          })
          .then((result) => {
            if (!mountedRef.current || !isOpenCurrent(session.connectionId, token)) {
              provider.close(result.terminalId).catch(() => {});
              clearPendingOpen(session.connectionId, token);
              return;
            }
            clearPendingOpen(session.connectionId, token);
            handleTerminalOpenResult(session, result);
          })
          .catch((err: unknown) => {
            clearPendingOpen(session.connectionId, token);
            writeConnectionOpenError(session.connectionId, err);
          });
        continue;
      }

      if (pendingOpenRef.current.has(session.connectionId)) continue;
      if (!tauriSshTerminalEventsReady) {
        setWsStatus(session.connectionId, 'connecting');
        continue;
      }

      setWsStatus(session.connectionId, 'connecting');
      const token = Symbol(session.connectionId);
      pendingOpenRef.current.set(session.connectionId, token);

      const provider = resolveTerminalSessionProvider(session.kind);
      provider
        .open({
          connectionId: session.connectionId,
          cols: session.cols,
          rows: session.rows,
        })
        .then((result) => {
          if (!mountedRef.current || !isOpenCurrent(session.connectionId, token)) {
            provider.close(result.terminalId).catch(() => {});
            clearPendingOpen(session.connectionId, token);
            return;
          }
          clearPendingOpen(session.connectionId, token);
          handleTerminalOpenResult(session, result);
        })
        .catch((err: unknown) => {
          clearPendingOpen(session.connectionId, token);
          writeConnectionOpenError(session.connectionId, err);
        });
    }

    // 清理已移除的 session
    for (const connId of [...terminalRefsMap.current.keys()]) {
      if (!currentSessions.find((s) => s.connectionId === connId)) {
        pendingOpenRef.current.delete(connId);
        terminalRefsMap.current.delete(connId);
        replayedOutputRef.current.delete(connId);
        clearOutputBuffer(connId);
        cwdBuffersRef.current.delete(connId);
        remoteProbeStartedRef.current.delete(connId);
        remoteProbeRunningRef.current.delete(connId);
        remoteProbeInputQueuesRef.current.delete(connId);
        const remoteProbeTimer = remoteProbeTimersRef.current.get(connId);
        if (remoteProbeTimer) {
          clearTimeout(remoteProbeTimer);
          remoteProbeTimersRef.current.delete(connId);
        }
        const cwdTimer = cwdTimersRef.current.get(connId);
        if (cwdTimer) {
          clearTimeout(cwdTimer);
          cwdTimersRef.current.delete(connId);
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    connectionIds,
    handleTerminalOpenResult,
    localTerminalEventsReady,
    tauriSshTerminalEventsReady,
    writeConnectionOpenError,
  ]);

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
      appendOutputBuffer(session.connectionId, data, terminalId);
      terminalRefsMap.current.get(session.connectionId)?.write(data);
      scheduleCwdParse(session.connectionId, data);
    }).then((unlisten) => {
      if (disposed) {
        unlisten();
        return;
      }
      unlistenOutput = unlisten;
    });

    const exitListener = onLocalTerminalExit(({ terminalId, code }) => {
      const session = useTerminalStore
        .getState()
        .sessions.find((s) => s.kind === 'local' && s.terminalId === terminalId);
      if (!session) return;

      setWsStatus(session.connectionId, 'closed');
      emitTerminalExit({ connectionId: session.connectionId, terminalId, code });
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

  useEffect(() => {
    let disposed = false;
    let unlistenOutput: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;

    const outputListener = onTauriSshTerminalOutput(({ terminalId, connectionId, data }) => {
      const session = useTerminalStore
        .getState()
        .sessions.find(
          (s) =>
            isTauriSshSession(s) && (s.terminalId === terminalId || s.connectionId === connectionId)
        );
      if (!session) return;

      if (!session.terminalId) {
        setTerminalId(session.connectionId, terminalId);
      }
      if (session.wsStatus !== 'open') {
        setWsStatus(session.connectionId, 'open');
      }
      clearConnectionLastError(session.connectionId);
      if (isTerminalOutputSilent(session.connectionId, terminalId)) {
        emitTerminalOutput({ connectionId: session.connectionId, terminalId, data });
        return;
      }
      appendOutputBuffer(session.connectionId, data, terminalId);
      terminalRefsMap.current.get(session.connectionId)?.write(data);
      scheduleCwdParse(session.connectionId, data);
      scheduleRemoteEnvironmentProbe(session, terminalId);
    }).then((unlisten) => {
      if (disposed) {
        unlisten();
        return;
      }
      unlistenOutput = unlisten;
    });

    const exitListener = onTauriSshTerminalExit(({ terminalId, connectionId, code }) => {
      const session = useTerminalStore
        .getState()
        .sessions.find(
          (s) =>
            isTauriSshSession(s) && (s.terminalId === terminalId || s.connectionId === connectionId)
        );
      if (!session) return;

      if (!session.terminalId) {
        setTerminalId(session.connectionId, terminalId);
      }
      setWsStatus(session.connectionId, 'closed');
      emitTerminalExit({ connectionId: session.connectionId, terminalId, code });
      markConnectionDisconnected(session.connectionId);
      const handle = terminalRefsMap.current.get(session.connectionId);
      const message = resolveSshDisconnectMessage(readOutputBuffer(session.connectionId), 'closed');
      if (message.title !== '连接已断开') {
        setConnectionLastError(
          session.connectionId,
          message.detail ? `${message.title}：${message.detail}` : message.title
        );
      }
      const visibleMessage = formatSshDisconnectMessage(message);
      appendOutputBuffer(session.connectionId, visibleMessage);
      handle?.write(visibleMessage);
    }).then((unlisten) => {
      if (disposed) {
        unlisten();
        return;
      }
      unlistenExit = unlisten;
    });

    Promise.all([outputListener, exitListener]).then(() => {
      if (!disposed) {
        setTauriSshTerminalEventsReady(true);
      }
    });

    return () => {
      disposed = true;
      setTauriSshTerminalEventsReady(false);
      unlistenOutput?.();
      unlistenExit?.();
    };
  }, [
    clearConnectionLastError,
    markConnectionDisconnected,
    scheduleRemoteEnvironmentProbe,
    scheduleCwdParse,
    setConnectionLastError,
    setTerminalId,
    setEnvironment,
    setWsStatus,
  ]);

  useEffect(() => {
    const handleAppendOutput = (event: Event) => {
      const detail = (event as CustomEvent<TerminalAppendOutputEvent>).detail;
      if (!detail?.connectionId || !detail.data) return;
      appendOutputBuffer(detail.connectionId, detail.data);
      terminalRefsMap.current.get(detail.connectionId)?.write(detail.data);
    };

    window.addEventListener(TERMINAL_APPEND_OUTPUT_EVENT, handleAppendOutput);
    return () => {
      window.removeEventListener(TERMINAL_APPEND_OUTPUT_EVENT, handleAppendOutput);
    };
  }, []);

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
      if (!session) return;

      if (session.kind === 'local') {
        if (session.terminalId && session.wsStatus !== 'closed' && session.wsStatus !== 'error') {
          writeLocalTerminal(session.terminalId, data).catch(() => {
            setWsStatus(connectionId, 'error');
          });
        }
        return;
      }

      if (isTauriSshSession(session)) {
        if (session.wsStatus === 'closed') {
          const message = resolveSshDisconnectMessage(readOutputBuffer(connectionId), 'closed');
          if (message.canReconnect && (data === '\r' || data === '\n' || data === '\r\n')) {
            handleReconnect(connectionId);
          }
          return;
        }

        if (session.terminalId && session.wsStatus !== 'error') {
          if (remoteProbeRunningRef.current.has(connectionId)) {
            const queuedInput = remoteProbeInputQueuesRef.current.get(connectionId) ?? [];
            queuedInput.push(data);
            remoteProbeInputQueuesRef.current.set(connectionId, queuedInput);
            return;
          }
          writeTauriSshTerminal(session.terminalId, data).catch(() => {
            setWsStatus(connectionId, 'error');
          });
        }
      }
    },
    [handleReconnect, setWsStatus]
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

      if (isTauriSshSession(session)) {
        if (session?.terminalId && session.wsStatus !== 'closed' && session.wsStatus !== 'error') {
          resizeTauriSshTerminal(session.terminalId, cols, rows).catch(() => {
            setWsStatus(connectionId, 'error');
          });
        }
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
              onMouseDownCapture={() => {
                if (activeId !== s.connectionId) {
                  setActive(s.connectionId);
                }
              }}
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
                  isActive={isVisible && s.connectionId === activeId}
                  isVisible={isVisible}
                />
              </ErrorBoundary>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export default TerminalTabs;
