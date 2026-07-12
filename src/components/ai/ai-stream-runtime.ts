import type { AiMessage, ToolCall } from './ai-types';

export interface AiStreamContext {
  aiMessageId: string;
  toolCalls: ToolCall[];
  sessionId?: string;
}

interface AiStoreBridge {
  setStreaming: (streaming: boolean) => void;
  updateMessage: (
    messageId: string,
    updates: Partial<AiMessage> | ((msg: AiMessage) => Partial<AiMessage>)
  ) => void;
}

/**
 * 跨组件/跨挂载存活的 AI 流运行时。
 * AIPanel 卸载后仍可 abort，避免 SSE 与工具执行成为孤儿任务。
 *
 * 通过 registerAiStoreBridge 注入 store，避免与 ai-store 循环依赖。
 */
class AiStreamRuntime {
  private abortController: AbortController | null = null;
  private streamCtx: AiStreamContext | null = null;
  private readonly injectedToolCalls = new Set<string>();
  private readonly activeToolExecutions = new Map<string, AbortController>();
  private sessionLoadSeq = 0;
  private storeBridge: AiStoreBridge | null = null;

  registerStoreBridge(bridge: AiStoreBridge): void {
    this.storeBridge = bridge;
  }

  getContext(): AiStreamContext | null {
    return this.streamCtx;
  }

  setContext(ctx: AiStreamContext | null): void {
    this.streamCtx = ctx;
  }

  beginStream(): AbortController {
    // 只中止上一条 SSE，不 cancel 仍在跑的客户端工具（可能仍在回传结果）。
    const previous = this.abortController;
    this.abortController = null;
    previous?.abort();

    const controller = new AbortController();
    this.abortController = controller;
    return controller;
  }

  getAbortSignal(): AbortSignal | undefined {
    return this.abortController?.signal;
  }

  isToolInjected(actionId: string): boolean {
    return this.injectedToolCalls.has(actionId);
  }

  markToolInjected(actionId: string): void {
    this.injectedToolCalls.add(actionId);
  }

  unmarkToolInjected(actionId: string): void {
    this.injectedToolCalls.delete(actionId);
  }

  trackToolExecution(actionId: string, controller: AbortController): void {
    this.activeToolExecutions.set(actionId, controller);
  }

  untrackToolExecution(actionId: string): void {
    this.activeToolExecutions.delete(actionId);
  }

  abortToolExecution(actionId: string): void {
    this.activeToolExecutions.get(actionId)?.abort();
    this.activeToolExecutions.delete(actionId);
  }

  beginSessionLoad(): number {
    this.sessionLoadSeq += 1;
    return this.sessionLoadSeq;
  }

  isSessionLoadCurrent(token: number): boolean {
    return token === this.sessionLoadSeq;
  }

  /**
   * 中止当前流与工具执行，并可选择写回消息状态。
   * finalize 幂等：多次调用安全。
   */
  abortActive(options?: {
    finalize?: boolean;
    reason?: 'user' | 'session-switch' | 'unmount' | 'replace' | 'stop';
  }): void {
    const finalize = options?.finalize ?? true;
    const controller = this.abortController;
    this.abortController = null;

    controller?.abort();

    for (const toolController of this.activeToolExecutions.values()) {
      toolController.abort();
    }
    this.activeToolExecutions.clear();

    if (!finalize) return;

    const ctx = this.streamCtx;
    this.streamCtx = null;
    this.injectedToolCalls.clear();

    const bridge = this.storeBridge;
    if (ctx && bridge) {
      bridge.updateMessage(ctx.aiMessageId, (message) => {
        const toolCalls = message.toolCalls?.map((toolCall) =>
          toolCall.status === 'pending' || toolCall.status === 'running'
            ? { ...toolCall, status: 'cancelled' as const }
            : toolCall
        );
        return {
          status: message.status === 'streaming' ? 'done' : message.status,
          ...(toolCalls ? { toolCalls } : {}),
        };
      });
    }

    bridge?.setStreaming(false);
  }
}

export const aiStreamRuntime = new AiStreamRuntime();
