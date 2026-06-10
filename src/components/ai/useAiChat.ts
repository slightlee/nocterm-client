import { useCallback, useRef, useState } from 'react';
import { useAiStore } from './ai-store';
import { useTerminalStore } from '../terminal/terminal-store';
import { chatStream } from './ai-api';
import type { AiMessage, AiStreamChunk, ToolCall, ToolConfirmRequest } from './ai-types';

/**
 * AI 对话核心 hook — 封装流式消息收发、工具调用确认等逻辑。
 * 从 AIPanel 中抽取，保持组件只关注布局。
 */
export function useAiChat() {
  const [toolConfirm, setToolConfirm] = useState<ToolConfirmRequest | null>(null);

  // 保存当前流式上下文，供 handleToolConfirm 闭包访问
  const streamCtxRef = useRef<{ aiMessageId: string; toolCalls: ToolCall[] } | null>(null);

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
  }, []);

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

  /** 处理工具调用确认/拒绝 */
  const handleToolConfirm = useCallback(
    (action: 'approve' | 'reject') => {
      const ctx = streamCtxRef.current;
      if (ctx) {
        const target = ctx.toolCalls.find((t) => t.id === toolConfirm?.toolCallId);
        if (target) {
          // 创建新对象，避免 mutable 修改
          const updated: ToolCall = {
            ...target,
            status: action === 'approve' ? 'running' : 'rejected',
          };
          const newToolCalls = ctx.toolCalls.map((t) => (t.id === updated.id ? updated : t));
          updateMessage(ctx.aiMessageId, { toolCalls: newToolCalls });
        }
      }
      // TODO: 将用户操作结果回传后端
      setToolConfirm(null);
    },
    [toolConfirm, updateMessage]
  );

  /** 发送消息并启动流式接收 */
  const handleSend = useCallback(
    (text: string) => {
      const sessionId = activeSessionId || undefined;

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
      const toolCalls: ToolCall[] = [];
      streamCtxRef.current = { aiMessageId, toolCalls };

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
        }
      };

      // 自动注入连接上下文（有终端连接时）
      const context = activeTerminal ? { connectionId: activeTerminal.connectionId } : undefined;

      chatStream({ sessionId, message: text, model, context }, (chunk: AiStreamChunk) => {
        if (chunk.type === 'thinking' && chunk.content) {
          fullThinking += chunk.content;
          updateMessage(aiMessageId, { thinking: fullThinking });
        } else if (chunk.type === 'text' && chunk.content) {
          fullText += chunk.content;
          updateMessage(aiMessageId, {
            content: [{ type: 'text', text: fullText }],
          });
        } else if (chunk.type === 'tool_call' && chunk.toolName) {
          const tc: ToolCall = {
            id: crypto.randomUUID(),
            name: chunk.toolName,
            arguments: chunk.content ?? '',
            status: 'pending',
          };
          toolCalls.push(tc);
          updateMessage(aiMessageId, { toolCalls: [...toolCalls] });

          setToolConfirm({
            toolCallId: tc.id,
            toolName: tc.name,
            arguments: tc.arguments,
            riskLevel: 'medium',
          });
        } else if (chunk.type === 'tool_result' && chunk.toolResult) {
          const lastTc = toolCalls[toolCalls.length - 1];
          if (lastTc) {
            const updated: ToolCall = { ...lastTc, result: chunk.toolResult, status: 'success' };
            const idx = toolCalls.length - 1;
            toolCalls[idx] = updated;
            updateMessage(aiMessageId, { toolCalls: [...toolCalls] });
          }
        } else if (chunk.type === 'done') {
          onDone(chunk.sessionId);
        } else if (chunk.type === 'error') {
          handleStreamError(aiMessageId, chunk.content ?? '请求失败');
        }
      })
        .then(() => {
          // 流正常结束但没收到 done 事件
          if (useAiStore.getState().isStreaming) {
            onDone();
          }
        })
        .catch((err: Error) => {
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
    ]
  );

  return {
    handleSend,
    handleToolConfirm,
    toolConfirm,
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
