import { useCallback, useRef } from 'react';
import { useAiStore } from './ai-store';
import { useTerminalStore } from '../terminal/terminal-store';
import { chatStream, postToolAction } from './ai-api';
import type { AiMessage, AiStreamChunk, ToolCall, ToolConfirmAction } from './ai-types';

/**
 * AI 对话核心 hook — 封装流式消息收发、工具调用确认等逻辑。
 * 从 AIPanel 中抽取，保持组件只关注布局。
 */
export function useAiChat() {
  const abortControllerRef = useRef<AbortController | null>(null);
  // 保存当前流式上下文，供 handleToolAction 闭包访问
  const streamCtxRef = useRef<{
    aiMessageId: string;
    toolCalls: ToolCall[];
    sessionId?: string;
  } | null>(null);

  const isStreaming = useAiStore((s) => s.isStreaming);
  const activeSessionId = useAiStore((s) => s.activeSessionId);
  const model = useAiStore((s) => s.model);

  // 读取当前终端连接信息（用于自动注入上下文）
  const terminalActiveId = useTerminalStore((s) => s.activeId);
  const terminalSessions = useTerminalStore((s) => s.sessions);
  const activeTerminal = terminalSessions.find((s) => s.connectionId === terminalActiveId);
  const addMessage = useAiStore((s) => s.addMessage);
  const updateMessage = useAiStore((s) => s.updateMessage);
  const setStreaming = useAiStore((s) => s.setStreaming);
  const addSession = useAiStore((s) => s.addSession);
  const initSession = useAiStore((s) => s.initSession);

  /** 统一清理流式上下文 */
  const clearStreamCtx = useCallback(() => {
    streamCtxRef.current = null;
    abortControllerRef.current = null;
  }, []);

  /** 停止当前流式输出 */
  const handleStop = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  /** 用户主动停止后的收尾逻辑 */
  const handleStreamAbort = useCallback(() => {
    const ctx = streamCtxRef.current;
    clearStreamCtx();
    if (ctx) {
      updateMessage(ctx.aiMessageId, { status: 'done' });
    }
    setStreaming(false);
  }, [clearStreamCtx, updateMessage, setStreaming]);

  /** 将流式错误写入消息并停止 */
  const handleStreamError = useCallback(
    (aiMessageId: string, errorMsg: string) => {
      clearStreamCtx();
      updateMessage(aiMessageId, {
        status: 'error',
        content: [{ type: 'text', text: errorMsg }],
      });
      setStreaming(false);
    },
    [clearStreamCtx, updateMessage, setStreaming]
  );

  /** 处理工具审批（用户点击 Allow / Reject） */
  const handleToolAction = useCallback(
    (toolCallId: string, action: ToolConfirmAction) => {
      const ctx = streamCtxRef.current;
      if (!ctx) return;

      const tc = ctx.toolCalls.find((t) => t.toolCallId === toolCallId || t.id === toolCallId);
      if (!tc) return;

      // 更新本地状态
      tc.status = action === 'approve' ? 'running' : 'rejected';
      updateMessage(ctx.aiMessageId, { toolCalls: [...ctx.toolCalls] });

      // 调用后端 API
      if (ctx.sessionId) {
        postToolAction({
          sessionId: ctx.sessionId,
          toolCallId: tc.toolCallId ?? tc.id,
          action,
        }).catch((err: Error) => {
          // API 调用失败，回退状态
          tc.status = 'error';
          tc.result = `审批请求失败: ${err.message}`;
          updateMessage(ctx.aiMessageId, { toolCalls: [...ctx.toolCalls] });
        });
      }
    },
    [updateMessage]
  );

  /** 发送消息并启动流式接收 */
  const handleSend = useCallback(
    (text: string) => {
      if (useAiStore.getState().isStreaming) return;

      const sessionId = activeSessionId || undefined;
      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      // 用户消息
      const userMessage: AiMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content: [{ type: 'text', text }],
        status: 'done',
        createdAt: Date.now(),
      };
      addMessage(userMessage);

      // AI 回复占位
      const aiMessageId = crypto.randomUUID();
      const aiMessage: AiMessage = {
        id: aiMessageId,
        role: 'assistant',
        content: [],
        status: 'streaming',
        createdAt: Date.now(),
      };
      addMessage(aiMessage);
      setStreaming(true);

      let fullText = '';
      let fullThinking = '';
      let orderIdx = 0;
      const toolCalls: ToolCall[] = [];
      streamCtxRef.current = { aiMessageId, toolCalls, sessionId };

      /** 流完成时的收尾逻辑 */
      const onDone = (doneSessionId?: string) => {
        clearStreamCtx();
        updateMessage(aiMessageId, { status: 'done' });
        setStreaming(false);

        // 首次对话创建会话
        if (!sessionId && doneSessionId) {
          addSession({
            sessionId: doneSessionId,
            title: text.slice(0, 50),
            model,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
          initSession(doneSessionId);
          // 更新 streamCtx 中的 sessionId（供后续 tool-action 使用）
          if (streamCtxRef.current) {
            streamCtxRef.current.sessionId = doneSessionId;
          }
        }
      };

      // 自动注入连接上下文（有终端连接时）
      const context = activeTerminal
        ? {
            connectionId: activeTerminal.connectionId,
            terminalId: activeTerminal.terminalId ?? undefined,
          }
        : undefined;

      chatStream(
        { sessionId, message: text, model, context },
        (chunk: AiStreamChunk) => {
          // 后端在每个 chunk 都带 sessionId，新会话时用它更新 ref
          if (chunk.sessionId && streamCtxRef.current && !streamCtxRef.current.sessionId) {
            streamCtxRef.current.sessionId = chunk.sessionId;
          }

          if (chunk.type === 'thinking' && chunk.content) {
            fullThinking += chunk.content;
            updateMessage(aiMessageId, { thinking: fullThinking });
          } else if (chunk.type === 'text' && chunk.content) {
            fullText += chunk.content;
            const currentOrder = orderIdx++;
            updateMessage(aiMessageId, (prev) => {
              const chunks = [
                ...(prev.streamChunks ?? []),
                { text: chunk.content!, order: currentOrder },
              ];
              return {
                content: [{ type: 'text', text: fullText }],
                streamChunks: chunks,
              };
            });
          } else if (chunk.type === 'tool_call' && chunk.toolName) {
            const tc: ToolCall = {
              id: crypto.randomUUID(),
              toolCallId: chunk.toolCallId,
              name: chunk.toolName,
              arguments: chunk.content ?? '',
              description: chunk.description ?? '',
              riskLevel: chunk.riskLevel ?? 'medium',
              requiresApproval: chunk.requiresApproval ?? true,
              status: chunk.riskLevel === 'high' ? 'blocked' : 'pending',
              order: orderIdx++,
            };
            toolCalls.push(tc);
            updateMessage(aiMessageId, { toolCalls: [...toolCalls] });

            // 不需要确认的工具，自动标记为 running（后端会自动执行并返回 tool_result）
            if (!chunk.requiresApproval) {
              tc.status = 'running';
              updateMessage(aiMessageId, { toolCalls: [...toolCalls] });
            }
          } else if (chunk.type === 'tool_result' && chunk.toolCallId) {
            // 根据 toolCallId 匹配工具调用
            const tc = toolCalls.find(
              (t) => t.toolCallId === chunk.toolCallId || t.id === chunk.toolCallId
            );
            if (tc) {
              tc.result = chunk.toolResult;
              tc.status = chunk.status ?? 'success';
              updateMessage(aiMessageId, { toolCalls: [...toolCalls] });
            }
          } else if (chunk.type === 'done') {
            onDone(chunk.sessionId);
          } else if (chunk.type === 'error') {
            handleStreamError(aiMessageId, chunk.content ?? '请求失败');
          }
        },
        abortController.signal
      )
        .then(() => {
          // 流正常结束但没收到 done 事件
          if (useAiStore.getState().isStreaming) {
            onDone();
          }
        })
        .catch((err: Error) => {
          if (err.name === 'AbortError') {
            handleStreamAbort();
            return;
          }
          handleStreamError(aiMessageId, err.message || '请求失败');
        });
    },
    [
      activeSessionId,
      model,
      activeTerminal,
      addMessage,
      updateMessage,
      setStreaming,
      addSession,
      initSession,
      clearStreamCtx,
      handleStreamError,
      handleStreamAbort,
    ]
  );

  return {
    handleSend,
    handleStop,
    handleToolAction,
    isStreaming,
    activeSessionId,
    model,
    // 当前连接上下文（供 ContextBanner 展示）
    activeConnection: activeTerminal
      ? {
          connectionId: activeTerminal.connectionId,
          name: activeTerminal.connectionName,
          host: activeTerminal.host,
        }
      : null,
  };
}
