import { create } from 'zustand';
import { DEFAULT_TERMINAL_SIZE } from '../../shared/config/runtime-defaults';
import type { TerminalSession } from './terminal-types';
import { createTerminalEnvironment, mergeTerminalEnvironment } from './terminal-environment';
import type { TerminalEnvironmentPatch } from './terminal-environment';

interface TerminalState {
  /** 打开的终端 Tab 列表 */
  sessions: TerminalSession[];
  /** 当前活跃的 connectionId */
  activeId: string | null;

  /** 打开新 Tab（如果已存在则切换） */
  openSession: (
    connectionId: string,
    connectionName: string,
    host: string,
    executionTarget?: TerminalSession['executionTarget']
  ) => void;
  /** 打开本地终端 Tab */
  openLocalSession: (connectionId: string, connectionName: string) => void;
  /** 关闭 Tab */
  closeSession: (connectionId: string) => void;
  /** 切换活跃 Tab */
  setActive: (connectionId: string) => void;
  /** 设置 terminalId（provider 返回后调用；传 null 表示清空传输层绑定） */
  setTerminalId: (connectionId: string, terminalId: string | null) => void;
  /**
   * 重置传输层：清空 terminalId 并设置状态。
   * 用于重连前、组件卸载后避免「有 terminalId 但 PTY 已死」的假连接态。
   */
  resetTransport: (connectionId: string, status?: TerminalSession['wsStatus']) => void;
  /** 更新终端连接状态 */
  setWsStatus: (connectionId: string, status: TerminalSession['wsStatus']) => void;
  /** 更新终端尺寸 */
  updateSize: (connectionId: string, cols: number, rows: number) => void;
  /** 更新当前工作目录 */
  setCwd: (connectionId: string, cwd: string) => void;
  /** 更新 AI 命令规划环境 */
  setEnvironment: (connectionId: string, environment: TerminalEnvironmentPatch) => void;
}

export const useTerminalStore = create<TerminalState>()((set, get) => ({
  sessions: [],
  activeId: null,

  openSession: (connectionId, connectionName, host, executionTarget = 'remote_terminal') => {
    const { sessions } = get();
    const existing = sessions.find((s) => s.connectionId === connectionId);

    if (existing) {
      set({
        activeId: connectionId,
        sessions: sessions.map((s) => ({ ...s, active: s.connectionId === connectionId })),
      });
      return;
    }

    const newSession: TerminalSession = {
      connectionId,
      connectionName,
      host,
      kind: 'remote',
      executionTarget,
      terminalId: null,
      wsStatus: 'closed',
      cols: DEFAULT_TERMINAL_SIZE.cols,
      rows: DEFAULT_TERMINAL_SIZE.rows,
      active: true,
      cwd: '~',
    };
    newSession.environment = createTerminalEnvironment(newSession);

    set({
      sessions: [...sessions.map((s) => ({ ...s, active: false })), newSession],
      activeId: connectionId,
    });
  },

  openLocalSession: (connectionId, connectionName) => {
    const { sessions } = get();
    const existing = sessions.find((s) => s.connectionId === connectionId);

    if (existing) {
      set({
        activeId: connectionId,
        sessions: sessions.map((s) => ({ ...s, active: s.connectionId === connectionId })),
      });
      return;
    }

    const newSession: TerminalSession = {
      connectionId,
      connectionName,
      host: 'localhost',
      kind: 'local',
      executionTarget: 'local_terminal',
      terminalId: null,
      wsStatus: 'closed',
      cols: DEFAULT_TERMINAL_SIZE.cols,
      rows: DEFAULT_TERMINAL_SIZE.rows,
      active: true,
      cwd: '~',
    };
    newSession.environment = createTerminalEnvironment(newSession);

    set({
      sessions: [...sessions.map((s) => ({ ...s, active: false })), newSession],
      activeId: connectionId,
    });
  },

  closeSession: (connectionId) => {
    const { sessions, activeId } = get();
    const remaining = sessions.filter((s) => s.connectionId !== connectionId);

    if (remaining.length === 0) {
      set({ sessions: [], activeId: null });
      return;
    }

    if (activeId === connectionId) {
      const lastSession = remaining[remaining.length - 1];
      set({
        sessions: remaining.map((s) => ({
          ...s,
          active: s.connectionId === lastSession.connectionId,
        })),
        activeId: lastSession.connectionId,
      });
    } else {
      const activeStillExists = remaining.some((s) => s.connectionId === activeId);
      if (activeStillExists) {
        set({ sessions: remaining });
        return;
      }
      const lastSession = remaining[remaining.length - 1];
      set({
        sessions: remaining.map((s) => ({
          ...s,
          active: s.connectionId === lastSession.connectionId,
        })),
        activeId: lastSession.connectionId,
      });
    }
  },

  setActive: (connectionId) => {
    if (!get().sessions.some((s) => s.connectionId === connectionId)) return;
    set({
      activeId: connectionId,
      sessions: get().sessions.map((s) => ({ ...s, active: s.connectionId === connectionId })),
    });
  },

  setTerminalId: (connectionId, terminalId) => {
    const current = get().sessions.find((s) => s.connectionId === connectionId);
    if (current?.terminalId === terminalId) return;

    set({
      sessions: get().sessions.map((s) =>
        s.connectionId === connectionId ? { ...s, terminalId } : s
      ),
    });
  },

  resetTransport: (connectionId, status = 'closed') => {
    const current = get().sessions.find((s) => s.connectionId === connectionId);
    if (!current) return;
    if (current.terminalId === null && current.wsStatus === status) return;

    set({
      sessions: get().sessions.map((s) =>
        s.connectionId === connectionId ? { ...s, terminalId: null, wsStatus: status } : s
      ),
    });
  },

  setWsStatus: (connectionId, wsStatus) => {
    const current = get().sessions.find((s) => s.connectionId === connectionId);
    if (current?.wsStatus === wsStatus) return;

    set({
      sessions: get().sessions.map((s) =>
        s.connectionId === connectionId ? { ...s, wsStatus } : s
      ),
    });
  },

  updateSize: (connectionId, cols, rows) => {
    const current = get().sessions.find((s) => s.connectionId === connectionId);
    if (current?.cols === cols && current.rows === rows) return;

    set({
      sessions: get().sessions.map((s) =>
        s.connectionId === connectionId ? { ...s, cols, rows } : s
      ),
    });
  },

  setCwd: (connectionId, cwd) => {
    const current = get().sessions.find((s) => s.connectionId === connectionId);
    if (current?.cwd === cwd) return;

    set({
      sessions: get().sessions.map((s) =>
        s.connectionId === connectionId
          ? { ...s, cwd, environment: mergeTerminalEnvironment({ ...s, cwd }, { cwd }) }
          : s
      ),
    });
  },

  setEnvironment: (connectionId, environment) => {
    const current = get().sessions.find((s) => s.connectionId === connectionId);
    if (!current) return;

    set({
      sessions: get().sessions.map((s) =>
        s.connectionId === connectionId
          ? { ...s, environment: mergeTerminalEnvironment(s, environment) }
          : s
      ),
    });
  },
}));
