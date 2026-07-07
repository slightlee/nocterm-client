export type TerminalExecutionTarget = 'remote_terminal' | 'local_terminal';
export type TerminalPlatform = 'macos' | 'linux' | 'windows' | 'unknown';
export type TerminalShell = 'zsh' | 'bash' | 'fish' | 'powershell' | 'cmd' | 'sh' | 'unknown';
export type TerminalEnvironmentName = 'dev' | 'staging' | 'production' | 'unknown';
export type TerminalIntegrationStatus = 'ready' | 'degraded' | 'unavailable';

/** 供 AI 命令规划使用的统一终端环境 */
export interface TerminalEnvironment {
  target: TerminalExecutionTarget;
  platform: TerminalPlatform;
  shell: TerminalShell;
  cwd?: string;
  user?: string;
  arch?: string;
  osVersion?: string;
  distro?: string;
  environment: TerminalEnvironmentName;
  isTty: boolean;
  integrationStatus: TerminalIntegrationStatus;
  degradationReason?: string;
  capabilities: string[];
}

/** 终端会话 */
export interface TerminalSession {
  connectionId: string;
  connectionName: string;
  host: string;
  /** 终端类型：远程 SSH 或本地 PTY */
  kind: 'remote' | 'local';
  /** 客户端终端执行目标 */
  executionTarget?: TerminalExecutionTarget;
  /** AI 命令规划环境 */
  environment?: TerminalEnvironment;
  /** Tauri 返回的 terminalId */
  terminalId: string | null;
  /** 终端连接状态 */
  wsStatus: 'connecting' | 'open' | 'closed' | 'error';
  /** 终端列数 */
  cols: number;
  /** 终端行数 */
  rows: number;
  /** 是否活跃（当前选中的 Tab） */
  active: boolean;
  /** 当前工作目录（从终端输出解析） */
  cwd: string;
}

/** 前端内部：向指定终端写入一段可见输出 */
export interface TerminalAppendOutputEvent {
  connectionId: string;
  terminalId?: string | null;
  data: string;
}

/** 前端内部：终端收到一段输出 */
export interface TerminalOutputEvent {
  connectionId: string;
  terminalId?: string | null;
  data: string;
}

/** 前端内部：终端退出或断开 */
export interface TerminalExitEvent {
  connectionId: string;
  terminalId?: string | null;
  code?: number | null;
}
