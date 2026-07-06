import { emitTerminalOutput } from './terminal-ui-events';

const TERMINAL_OUTPUT_BUFFER_LIMIT = 200_000;
const TERMINAL_OUTPUT_STORAGE_PREFIX = 'nocterm:terminal-output:';

function getOutputBufferKey(connectionId: string): string {
  return `${TERMINAL_OUTPUT_STORAGE_PREFIX}${connectionId}`;
}

export function readOutputBuffer(connectionId: string): string {
  try {
    return window.sessionStorage.getItem(getOutputBufferKey(connectionId)) ?? '';
  } catch {
    return '';
  }
}

export function appendOutputBuffer(
  connectionId: string,
  data: string,
  terminalId?: string | null
): void {
  try {
    const key = getOutputBufferKey(connectionId);
    const current = window.sessionStorage.getItem(key) ?? '';
    window.sessionStorage.setItem(key, (current + data).slice(-TERMINAL_OUTPUT_BUFFER_LIMIT));
  } catch {
    // sessionStorage 可能被禁用或超限，终端实时输出不受影响。
  }
  emitTerminalOutput({ connectionId, terminalId, data });
}

export function clearOutputBuffer(connectionId: string): void {
  try {
    window.sessionStorage.removeItem(getOutputBufferKey(connectionId));
  } catch {
    // 忽略存储清理失败。
  }
}
