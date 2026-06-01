/** 终端会话 */
export interface TerminalSession {
  connectionId: string;
  connectionName: string;
  host: string;
  /** 终端列数 */
  cols: number;
  /** 终端行数 */
  rows: number;
  /** 是否活跃（当前选中的 Tab） */
  active: boolean;
}

/** 终端输入（客户端 → 服务端） */
export interface TerminalInput {
  type: 'input';
  connectionId: string;
  data: string;
}

/** 终端窗口大小变更（客户端 → 服务端） */
export interface TerminalResize {
  type: 'resize';
  connectionId: string;
  cols: number;
  rows: number;
}

/** 终端输出（服务端 → 客户端） */
export interface TerminalOutput {
  type: 'output';
  connectionId: string;
  data: string;
}

/** 终端错误（服务端 → 客户端） */
export interface TerminalError {
  type: 'error';
  connectionId: string;
  message: string;
}

/** WebSocket 消息类型联合 */
export type WsTerminalMessage = TerminalInput | TerminalResize | TerminalOutput | TerminalError;
