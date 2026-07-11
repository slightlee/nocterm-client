import type { TerminalHandle } from './Terminal';
import { clearOutputBuffer, readOutputBuffer } from './terminal-output-buffer';

type OpenToken = symbol;

/**
 * 终端会话运行时：集中持有 UI handle、输出回放标记、open 令牌。
 * hooks 通过 runtime 协作，避免在 TerminalTabs 上散落多个 Map/Set/ref。
 */
export class TerminalSessionRuntime {
  private readonly handles = new Map<string, TerminalHandle>();
  private readonly replayedOutput = new Set<string>();
  private readonly pendingOpen = new Map<string, OpenToken>();
  private mounted = false;

  setMounted(mounted: boolean): void {
    this.mounted = mounted;
  }

  isMounted(): boolean {
    return this.mounted;
  }

  /** 绑定/解绑 xterm 句柄；首次绑定时回放缓冲输出。 */
  setHandle(connectionId: string, handle: TerminalHandle | null): void {
    if (handle) {
      this.handles.set(connectionId, handle);
      if (!this.replayedOutput.has(connectionId)) {
        this.replayedOutput.add(connectionId);
        const buffered = readOutputBuffer(connectionId);
        if (buffered) {
          window.setTimeout(() => handle.write(buffered), 0);
        }
      }
      return;
    }
    this.handles.delete(connectionId);
  }

  write(connectionId: string, data: string): void {
    this.handles.get(connectionId)?.write(data);
  }

  hasHandle(connectionId: string): boolean {
    return this.handles.has(connectionId);
  }

  handleConnectionIds(): string[] {
    return [...this.handles.keys()];
  }

  /** 开始 open；若已有 pending 则返回 null。 */
  beginOpen(connectionId: string): OpenToken | null {
    if (this.pendingOpen.has(connectionId)) return null;
    const token = Symbol(connectionId);
    this.pendingOpen.set(connectionId, token);
    return token;
  }

  isOpenCurrent(connectionId: string, token: OpenToken): boolean {
    return this.pendingOpen.get(connectionId) === token;
  }

  hasPendingOpen(connectionId: string): boolean {
    return this.pendingOpen.has(connectionId);
  }

  clearPendingOpen(connectionId: string, token?: OpenToken): void {
    if (token !== undefined && this.pendingOpen.get(connectionId) !== token) return;
    this.pendingOpen.delete(connectionId);
  }

  /** 关闭 Tab / 清理会话时调用：去掉 handle、pending、回放标记和输出缓冲。 */
  clearSession(connectionId: string): void {
    this.pendingOpen.delete(connectionId);
    this.handles.delete(connectionId);
    this.replayedOutput.delete(connectionId);
    clearOutputBuffer(connectionId);
  }

  /** 重连前：取消 pending，保留 handle 与滚动缓冲（用户可见历史）。 */
  prepareReconnect(connectionId: string): void {
    this.pendingOpen.delete(connectionId);
  }

  clearAll(): void {
    this.pendingOpen.clear();
    this.handles.clear();
    this.replayedOutput.clear();
  }
}

export function createTerminalSessionRuntime(): TerminalSessionRuntime {
  return new TerminalSessionRuntime();
}
