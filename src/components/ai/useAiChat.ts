import { useCallback, useRef } from 'react';
import { useAiStore } from './ai-store';
import { useTerminalStore } from '../terminal/terminal-store';
import { chatStream } from './ai-api';
import { resolveToolResultReporterClient } from './tool-result-reporter-client';
import { executeInTerminal } from '../terminal/terminal-execution-bridge';
import { resolveTerminalEnvironment } from '../terminal/terminal-environment';
import type { TerminalSession } from '../terminal/terminal-types';
import type {
  AiContextDraft,
  AiMessage,
  AiStreamChunk,
  ToolCall,
  ToolConfirmAction,
} from './ai-types';

const CLIENT_TERMINAL_TARGETS = new Set(['remote_terminal', 'local_terminal']);
const EMPTY_TERMINAL_RESULT = '命令执行完成，未采集到可见输出。';

type AiStreamChunkWire = AiStreamChunk & {
  session_id?: string;
  conversationId?: string;
  conversation_id?: string;
  tool_name?: string;
  tool_result?: string;
  tool_call_id?: string;
  risk_level?: AiStreamChunk['riskLevel'];
  requires_approval?: boolean;
  expected_mode?: AiStreamChunk['expectedMode'];
  approval_strength?: AiStreamChunk['approvalStrength'];
  policy_summary?: string;
  execution_target?: AiStreamChunk['executionTarget'];
  target_connection_name?: string;
  target_host?: string;
  target_cwd?: string;
  exit_code?: number | null;
  duration_ms?: number;
  timed_out?: boolean;
  protocol_version?: string;
};

function extractCommand(argumentsText: string): string | null {
  try {
    const args = JSON.parse(argumentsText) as { command?: unknown };
    return typeof args.command === 'string' && args.command.trim() ? args.command : null;
  } catch {
    return null;
  }
}

function normalizeStreamChunk(chunk: AiStreamChunk): AiStreamChunk {
  const wire = chunk as AiStreamChunkWire;
  return {
    ...chunk,
    sessionId: wire.sessionId ?? wire.session_id ?? wire.conversationId ?? wire.conversation_id,
    toolName: wire.toolName ?? wire.tool_name,
    toolResult: wire.toolResult ?? wire.tool_result,
    toolCallId: wire.toolCallId ?? wire.tool_call_id,
    riskLevel: wire.riskLevel ?? wire.risk_level,
    requiresApproval: wire.requiresApproval ?? wire.requires_approval,
    expectedMode: wire.expectedMode ?? wire.expected_mode,
    approvalStrength: wire.approvalStrength ?? wire.approval_strength,
    policySummary: wire.policySummary ?? wire.policy_summary,
    executionTarget: wire.executionTarget ?? wire.execution_target,
    targetConnectionName: wire.targetConnectionName ?? wire.target_connection_name,
    targetHost: wire.targetHost ?? wire.target_host,
    targetCwd: wire.targetCwd ?? wire.target_cwd,
    exitCode: wire.exitCode ?? wire.exit_code,
    durationMs: wire.durationMs ?? wire.duration_ms,
    truncated: wire.truncated,
    redacted: wire.redacted,
    timedOut: wire.timedOut ?? wire.timed_out,
    degraded: wire.degraded,
    protocolVersion: wire.protocolVersion ?? wire.protocol_version,
  };
}

function getActiveTerminalSnapshot(): TerminalSession | undefined {
  const terminalState = useTerminalStore.getState();
  const activeById = terminalState.sessions.find(
    (session) => session.connectionId === terminalState.activeId
  );
  if (activeById) return activeById;

  const activeSessions = terminalState.sessions.filter((session) => session.active);
  if (activeSessions.length !== 1) return undefined;

  terminalState.setActive(activeSessions[0].connectionId);
  return activeSessions[0];
}

/**
 * AI 对话核心 hook — 封装流式消息收发、工具调用确认等逻辑。
 * 从 AIPanel 中抽取，保持组件只关注布局。
 */
export function useAiChat() {
  const abortControllerRef = useRef<AbortController | null>(null);
  const injectedToolCallsRef = useRef<Set<string>>(new Set());
  const activeToolExecutionsRef = useRef<Map<string, AbortController>>(new Map());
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
  const activeTerminal =
    terminalSessions.find((s) => s.connectionId === terminalActiveId) ??
    (() => {
      const activeSessions = terminalSessions.filter((s) => s.active);
      return activeSessions.length === 1 ? activeSessions[0] : undefined;
    })();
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
    activeToolExecutionsRef.current.forEach((controller) => controller.abort());
    activeToolExecutionsRef.current.clear();
    clearStreamCtx();
    if (ctx) {
      const toolCalls = ctx.toolCalls.map((toolCall) =>
        toolCall.status === 'pending' || toolCall.status === 'running'
          ? { ...toolCall, status: 'cancelled' as const }
          : toolCall
      );
      updateMessage(ctx.aiMessageId, { status: 'done', toolCalls });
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

  const executeClientTerminalTool = useCallback(
    async (tc: ToolCall, sessionId: string, aiMessageId: string, toolCalls: ToolCall[]) => {
      const actionId = tc.toolCallId ?? tc.id;
      if (injectedToolCallsRef.current.has(actionId)) return;
      if (!tc.executionTarget || !CLIENT_TERMINAL_TARGETS.has(tc.executionTarget)) return;
      if (tc.name !== 'execute_command') return;
      const command = extractCommand(tc.arguments);
      if (!command || !tc.targetConnectionId) {
        throw new Error('客户端执行缺少命令或连接上下文');
      }
      if (!tc.targetTerminalId) {
        throw new Error('当前终端尚未就绪');
      }
      const targetSession = useTerminalStore
        .getState()
        .sessions.find((session) => session.connectionId === tc.targetConnectionId);
      if (!targetSession || targetSession.terminalId !== tc.targetTerminalId) {
        throw new Error('工具目标终端已不存在或已切换');
      }

      injectedToolCallsRef.current.add(actionId);
      const resultReporterClient = resolveToolResultReporterClient();
      const executionAbortController = new AbortController();
      activeToolExecutionsRef.current.set(actionId, executionAbortController);
      try {
        const result = await executeInTerminal({
          toolCallId: actionId,
          connectionId: tc.targetConnectionId,
          terminalId: tc.targetTerminalId,
          executionTarget: tc.executionTarget,
          command,
          signal: executionAbortController.signal,
        });
        if (tc.status === 'cancelled') return;
        tc.status = result.status === 'timeout' ? 'timeout' : result.status;
        tc.result = result.output || result.error || EMPTY_TERMINAL_RESULT;
        tc.exitCode = result.exitCode;
        tc.durationMs = result.durationMs;
        tc.truncated = result.truncated;
        tc.redacted = result.redacted;
        tc.timedOut = result.timedOut;
        tc.degraded = result.degraded;
        tc.protocolVersion = result.protocolVersion;
        updateMessage(aiMessageId, { toolCalls: [...toolCalls] });
        await resultReporterClient.postResult({
          sessionId,
          toolCallId: actionId,
          status: result.status,
          connectionId: tc.targetConnectionId,
          terminalId: tc.targetTerminalId,
          executionTarget: tc.executionTarget,
          result: result.output || EMPTY_TERMINAL_RESULT,
          exitCode: result.exitCode,
          durationMs: result.durationMs,
          truncated: result.truncated,
          redacted: result.redacted,
          timedOut: result.timedOut,
          degraded: result.degraded,
          protocolVersion: result.protocolVersion,
          error: result.error,
        });
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        injectedToolCallsRef.current.delete(actionId);
        if (tc.status === 'cancelled') return;
        const message = err instanceof Error ? err.message : String(err);
        tc.status = 'error';
        tc.result = `工具请求失败: ${message}`;
        updateMessage(aiMessageId, { toolCalls: [...toolCalls] });
        await resultReporterClient
          .postResult({
            sessionId,
            toolCallId: actionId,
            status: 'error',
            error: message,
          })
          .catch(() => {});
      } finally {
        activeToolExecutionsRef.current.delete(actionId);
      }
    },
    [updateMessage]
  );

  /** 处理工具审批（用户点击 Allow / Reject） */
  const handleToolAction = useCallback(
    (toolCallId: string, action: ToolConfirmAction) => {
      const state = useAiStore.getState();
      const streamCtx = streamCtxRef.current;
      let aiMessageId = streamCtx?.aiMessageId;
      let toolCalls = streamCtx?.toolCalls;
      const sessionId = streamCtx?.sessionId ?? state.activeSessionId ?? undefined;

      let tc = toolCalls?.find((t) => t.toolCallId === toolCallId || t.id === toolCallId);
      if (!tc) {
        const message = state.messages.find((item) =>
          item.toolCalls?.some((t) => t.toolCallId === toolCallId || t.id === toolCallId)
        );
        aiMessageId = message?.id;
        toolCalls = message?.toolCalls;
        tc = toolCalls?.find((t) => t.toolCallId === toolCallId || t.id === toolCallId);
      }

      if (!aiMessageId || !toolCalls) return;
      if (!tc) return;
      const actionId = tc.toolCallId ?? tc.id;

      if (!sessionId) {
        tc.status = 'error';
        tc.result = '工具请求失败: 缺少会话上下文，请重新发送消息后再试';
        updateMessage(aiMessageId, { toolCalls: [...toolCalls] });
        return;
      }

      // 更新本地状态
      if (action === 'approve') {
        tc.status = 'running';
      } else if (action === 'cancel') {
        tc.status = 'cancelled';
        activeToolExecutionsRef.current.get(actionId)?.abort();
      } else {
        tc.status = 'rejected';
      }
      updateMessage(aiMessageId, { toolCalls: [...toolCalls] });

      // 提交工具动作
      const resultReporterClient = resolveToolResultReporterClient();
      resultReporterClient
        .postAction({
          sessionId,
          toolCallId: actionId,
          action,
        })
        .then(() => {})
        .catch((err: Error) => {
          if (tc.status === 'cancelled') {
            return;
          }
          // API 调用失败，回退状态
          tc.status = 'error';
          tc.result = `工具请求失败: ${err.message}`;
          updateMessage(aiMessageId, { toolCalls: [...toolCalls] });
          if (
            action === 'approve' &&
            tc.executionTarget &&
            CLIENT_TERMINAL_TARGETS.has(tc.executionTarget)
          ) {
            resultReporterClient
              .postResult({
                sessionId,
                toolCallId: tc.toolCallId ?? tc.id,
                status: 'error',
                error: err.message,
              })
              .catch(() => {});
          }
        });
    },
    [updateMessage]
  );

  /** 发送消息并启动流式接收 */
  const handleSend = useCallback(
    (text: string, contextDraft?: AiContextDraft) => {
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
        const resolvedSessionId = doneSessionId ?? streamCtxRef.current?.sessionId;
        updateMessage(aiMessageId, { status: 'done' });
        setStreaming(false);

        // 首次对话创建会话
        if (!sessionId && resolvedSessionId) {
          addSession({
            sessionId: resolvedSessionId,
            title: text.slice(0, 50),
            model,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
          initSession(resolvedSessionId);
          if (streamCtxRef.current) {
            streamCtxRef.current.sessionId = resolvedSessionId;
          }
        }
        clearStreamCtx();
      };

      const requestTerminal = getActiveTerminalSnapshot();

      // 自动注入连接上下文（有终端连接时）
      const context = requestTerminal
        ? {
            connectionId: requestTerminal.connectionId,
            connectionName: requestTerminal.connectionName,
            host: requestTerminal.host,
            terminalId: requestTerminal.terminalId ?? undefined,
            executionTarget: requestTerminal.executionTarget,
            cwd: requestTerminal.cwd,
            terminalEnvironment: resolveTerminalEnvironment(requestTerminal),
            ...contextDraft,
          }
        : contextDraft?.terminalOutput
          ? contextDraft
          : undefined;

      chatStream(
        {
          sessionId,
          message: text,
          model,
          context,
        },
        (rawChunk: AiStreamChunk) => {
          const chunk = normalizeStreamChunk(rawChunk);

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
            const requiresApproval = chunk.requiresApproval ?? true;
            const tc: ToolCall = {
              id: crypto.randomUUID(),
              toolCallId: chunk.toolCallId,
              name: chunk.toolName,
              arguments: chunk.content ?? '',
              description: chunk.description ?? '',
              riskLevel: chunk.riskLevel ?? 'medium',
              requiresApproval,
              expectedMode: chunk.expectedMode,
              approvalStrength: chunk.approvalStrength,
              policySummary: chunk.policySummary,
              executionTarget: chunk.executionTarget ?? requestTerminal?.executionTarget,
              targetConnectionId: requestTerminal?.connectionId,
              targetTerminalId: requestTerminal?.terminalId ?? undefined,
              targetConnectionName: chunk.targetConnectionName ?? requestTerminal?.connectionName,
              targetHost: chunk.targetHost ?? requestTerminal?.host,
              targetCwd: chunk.targetCwd ?? requestTerminal?.cwd,
              status: requiresApproval ? 'pending' : 'running',
              order: orderIdx++,
            };
            toolCalls.push(tc);
            updateMessage(aiMessageId, { toolCalls: [...toolCalls] });
          } else if (chunk.type === 'tool_status' && chunk.toolCallId) {
            const tc = toolCalls.find(
              (t) => t.toolCallId === chunk.toolCallId || t.id === chunk.toolCallId
            );
            if (tc && chunk.status) {
              tc.status = chunk.status;
              updateMessage(aiMessageId, { toolCalls: [...toolCalls] });
              const currentSessionId = streamCtxRef.current?.sessionId;
              if (chunk.status === 'running' && currentSessionId) {
                executeClientTerminalTool(tc, currentSessionId, aiMessageId, toolCalls).catch(
                  () => {}
                );
              }
            }
          } else if (chunk.type === 'tool_output' && chunk.toolCallId) {
            const tc = toolCalls.find(
              (t) => t.toolCallId === chunk.toolCallId || t.id === chunk.toolCallId
            );
            if (tc && chunk.content) {
              tc.status = chunk.status ?? 'running';
              tc.result = `${tc.result ?? ''}${chunk.content}`;
              updateMessage(aiMessageId, { toolCalls: [...toolCalls] });
            }
          } else if (chunk.type === 'tool_result' && chunk.toolCallId) {
            // 根据 toolCallId 匹配工具调用
            const tc = toolCalls.find(
              (t) => t.toolCallId === chunk.toolCallId || t.id === chunk.toolCallId
            );
            if (tc) {
              tc.status = chunk.status ?? 'success';
              if (chunk.toolResult !== undefined) tc.result = chunk.toolResult;
              if (chunk.exitCode !== undefined) tc.exitCode = chunk.exitCode;
              if (chunk.durationMs !== undefined) tc.durationMs = chunk.durationMs;
              if (chunk.truncated !== undefined) tc.truncated = chunk.truncated;
              if (chunk.redacted !== undefined) tc.redacted = chunk.redacted;
              if (chunk.timedOut !== undefined) tc.timedOut = chunk.timedOut;
              if (chunk.degraded !== undefined) tc.degraded = chunk.degraded;
              if (chunk.protocolVersion !== undefined) tc.protocolVersion = chunk.protocolVersion;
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
      addMessage,
      updateMessage,
      setStreaming,
      addSession,
      initSession,
      clearStreamCtx,
      handleStreamError,
      handleStreamAbort,
      executeClientTerminalTool,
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
