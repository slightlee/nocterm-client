import { post } from '../../shared/api/http-client';

/** 打开终端，返回 terminalId */
export function openTerminal(connectionId: string): Promise<string> {
  return post<string>('/api/v1/terminal/open', { connectionId });
}

/** 关闭终端 */
export function closeTerminal(terminalId: string): Promise<void> {
  return post<void>('/api/v1/terminal/close', { terminalId });
}
