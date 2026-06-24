import { get, post } from '../../shared/api/http-client';

/** 打开终端，返回 terminalId */
export async function openTerminal(connectionId: string): Promise<string> {
  const data = await post<unknown>('/api/v1/terminal/open', { connectionId });
  if (typeof data === 'string') return data;
  if (typeof data === 'object' && data !== null && 'terminalId' in data) {
    return (data as { terminalId: string }).terminalId;
  }
  throw new Error('Invalid terminal open response');
}

/** 关闭终端 */
export function closeTerminal(terminalId: string): Promise<void> {
  return post<void>('/api/v1/terminal/close', { terminalId });
}

/** 探测终端是否存活 */
export async function checkTerminalAlive(terminalId: string): Promise<boolean> {
  try {
    await get(`/api/v1/terminal/${terminalId}/alive`);
    return true;
  } catch {
    return false;
  }
}
