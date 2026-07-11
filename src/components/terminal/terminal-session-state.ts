import type { TerminalSession } from './terminal-types';

export type TerminalWsStatus = TerminalSession['wsStatus'];

/**
 * 终端传输层状态机（与 UI Tab 生命周期解耦）：
 *
 *   closed ──open──► connecting ──ready──► open
 *      ▲                 │                  │
 *      │                 ├─fail──► error    ├─exit/close──► closed
 *      │                 └─cancel─► closed  └─fail────────► error
 *      └──────────── reconnect / reopen ───────────────────┘
 *
 * 规则：
 * - 只有没有 terminalId、且不在 pending open 时才自动 open
 * - 可写输入：connecting | open（error/closed 拒绝，closed 时可 Enter 触发重连）
 * - 重连必须先 close 旧 PTY，再清空 terminalId，再 open
 */

/** 是否允许把用户输入写入底层 PTY/SSH。 */
export function canWriteToTransport(status: TerminalWsStatus): boolean {
  return status === 'connecting' || status === 'open';
}

/** 是否允许 resize 底层终端。 */
export function canResizeTransport(status: TerminalWsStatus): boolean {
  return status === 'connecting' || status === 'open';
}

/** 是否应在当前 effect 周期自动发起 open。 */
export function shouldAutoOpenSession(
  session: Pick<TerminalSession, 'terminalId'>,
  isPendingOpen: boolean
): boolean {
  return !session.terminalId && !isPendingOpen;
}

/** 断开后是否允许用 Enter 触发重连。 */
export function canEnterToReconnect(status: TerminalWsStatus, canReconnect: boolean): boolean {
  return status === 'closed' && canReconnect;
}

/** provider.open 成功后是否立即标记为 open（local/remote 统一）。 */
export function shouldMarkOpenOnProviderReady(): boolean {
  return true;
}

/** 重连前需要关闭的旧 terminalId。 */
export function getTerminalIdToClose(session: Pick<TerminalSession, 'terminalId'>): string | null {
  return session.terminalId;
}
