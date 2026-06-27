/** 终端会话 */
export interface TerminalSession {
  connectionId: string;
  connectionName: string;
  host: string;
  /** 终端类型：远程 SSH 或本地 PTY */
  kind: 'remote' | 'local';
  /** 后端返回的 terminalId，用于 WebSocket 连接 */
  terminalId: string | null;
  /** WebSocket 连接状态 */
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

// ====== WebSocket 消息格式 ======

/** 客户端 → 服务端：用户输入 */
export interface TerminalInput {
  type: 'input';
  data: string;
}

/** 客户端 → 服务端：窗口大小变更 */
export interface TerminalResize {
  type: 'resize';
  cols: number;
  rows: number;
}

/** 服务端 → 客户端：终端输出 */
export interface TerminalOutput {
  type: 'output';
  data: string;
}

/** 服务端 → 客户端：终端就绪 */
export interface TerminalReady {
  type: 'ready';
  terminalId: string;
}

/** 服务端 → 客户端：终端错误（带错误码） */
export interface TerminalError {
  type: 'error';
  code?: string;
  message: string;
}

/** WebSocket 消息类型联合 */
export type WsTerminalMessage =
  | TerminalInput
  | TerminalResize
  | TerminalOutput
  | TerminalReady
  | TerminalError;
