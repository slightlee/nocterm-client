import { useCallback, useEffect } from 'react';
import { customProfileIdFromSelection, isCustomModelSelection, useAiStore } from './ai-store';
import { getAiModelApiKey } from './ai-model-profile-api';
import { useTerminalStore } from '../terminal/terminal-store';
import { chatStream } from './ai-api';
import { aiStreamRuntime } from './ai-stream-runtime';
import { resolveToolResultReporterClient } from './tool-result-reporter-client';
import { executeInTerminal } from '../terminal/terminal-execution-bridge';
import { resolveTerminalEnvironment } from '../terminal/terminal-environment';
import { BASE_URL, isNetworkApiError } from '../../shared/api/http-client';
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
const AI_SERVICE_UNAVAILABLE_MESSAGE = `AI 服务连接失败（${BASE_URL}）。终端、连接和文件管理仍可正常使用；若要使用 AI 对话，请启动本地 AI 服务或检查服务地址`;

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

/** 只读解析当前终端上下文，不修改 active tab。 */
function getActiveTerminalSnapshot(): TerminalSession | undefined {
  const terminalState = useTerminalStore.getState();
  const activeById = terminalState.sessions.find(
    (session) => session.connectionId === terminalState.activeId
  );
  if (activeById) return activeById;

  const activeSessions = terminalState.sessions.filter((session) => session.active);
  return activeSessions.length === 1 ? activeSessions[0] : undefined;
}

function isClientTerminalTool(tc: ToolCall): boolean {
  return (
    tc.name === 'execute_command' &&
    !!tc.executionTarget &&
    CLIENT_TERMINAL_TARGETS.has(tc.executionTarget)
  );
}

/**
 * AI 对话核心 hook — 封装流式消息收发、工具调用确认等逻辑。
 * 流与工具执行状态放在 aiStreamRuntime，避免面板卸载后无法 abort。
 */
export function useAiChat() {
  const isStreaming = useAiStore((s) => s.isStreaming);
  const activeSessionId = useAiStore((s) => s.activeSessionId);
  const model = useAiStore((s) => s.model);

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
  const ensureSessionBound = useAiStore((s) => s.ensureSessionBound);
  const markAiServiceUnavailable = useAiStore((s) => s.markAiServiceUnavailable);

  // 面板卸载时中止流与工具，避免孤儿 SSE。
  useEffect(() => {
    return () => {
      aiStreamRuntime.abortActive({ finalize: true, reason: 'unmount' });
    };
  }, []);

  const handleStop = useCallback(() => {
    aiStreamRuntime.abortActive({ finalize: true, reason: 'stop' });
  }, []);

  const handleStreamError = useCallback(
    (aiMessageId: string, errorMsg: string) => {
      aiStreamRuntime.setContext(null);
      updateMessage(aiMessageId, {
        status: 'error',
        content: [{ type: 'text', text: errorMsg }],
      });
      setStreaming(false);
    },
    [updateMessage, setStreaming]
  );

  const executeClientTerminalTool = useCallback(
    async (tc: ToolCall, sessionId: string, aiMessageId: string, toolCalls: ToolCall[]) => {
      const actionId = tc.toolCallId ?? tc.id;
      if (aiStreamRuntime.isToolInjected(actionId)) return;
      if (!isClientTerminalTool(tc)) return;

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

      aiStreamRuntime.markToolInjected(actionId);
      const resultReporterClient = resolveToolResultReporterClient();
      const executionAbortController = new AbortController();
      aiStreamRuntime.trackToolExecution(actionId, executionAbortController);
      try {
        const result = await executeInTerminal({
          toolCallId: actionId,
          connectionId: tc.targetConnectionId,
          terminalId: tc.targetTerminalId,
          executionTarget: tc.executionTarget!,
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
        aiStreamRuntime.unmarkToolInjected(actionId);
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
        aiStreamRuntime.untrackToolExecution(actionId);
      }
    },
    [updateMessage]
  );

  const startClientTerminalTool = useCallback(
    (tc: ToolCall, sessionId: string, aiMessageId: string, toolCalls: ToolCall[]) => {
      if (!isClientTerminalTool(tc)) return;
      if (tc.status === 'cancelled' || tc.status === 'rejected') return;
      executeClientTerminalTool(tc, sessionId, aiMessageId, toolCalls).catch(() => {});
    },
    [executeClientTerminalTool]
  );

  /** 处理工具审批（用户点击 Allow / Reject） */
  const handleToolAction = useCallback(
    (toolCallId: string, action: ToolConfirmAction) => {
      const state = useAiStore.getState();
      const streamCtx = aiStreamRuntime.getContext();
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

      if (action === 'approve') {
        tc.status = 'running';
      } else if (action === 'cancel') {
        tc.status = 'cancelled';
        aiStreamRuntime.abortToolExecution(actionId);
      } else {
        tc.status = 'rejected';
      }
      updateMessage(aiMessageId, { toolCalls: [...toolCalls] });

      const resultReporterClient = resolveToolResultReporterClient();
      resultReporterClient
        .postAction({
          sessionId,
          toolCallId: actionId,
          action,
        })
        .then(() => {
          // 批准成功后由客户端直接执行，不依赖后续 SSE tool_status。
          if (action === 'approve' && aiMessageId && toolCalls && tc) {
            startClientTerminalTool(tc, sessionId, aiMessageId, toolCalls);
          }
        })
        .catch((err: Error) => {
          if (tc.status === 'cancelled') {
            return;
          }
          tc.status = 'error';
          tc.result = `工具请求失败: ${err.message}`;
          updateMessage(aiMessageId, { toolCalls: [...toolCalls] });
          if (action === 'approve' && isClientTerminalTool(tc)) {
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
    [startClientTerminalTool, updateMessage]
  );

  /** 发送消息并启动流式接收 */
  const handleSend = useCallback(
    (text: string, contextDraft?: AiContextDraft) => {
      if (useAiStore.getState().isStreaming) return;

      const sessionId = activeSessionId || undefined;
      const abortController = aiStreamRuntime.beginStream();

      const userMessage: AiMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content: [{ type: 'text', text }],
        status: 'done',
        createdAt: Date.now(),
      };
      addMessage(userMessage);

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
      aiStreamRuntime.setContext({ aiMessageId, toolCalls, sessionId });

      const onDone = (doneSessionId?: string) => {
        const ctx = aiStreamRuntime.getContext();
        const resolvedSessionId = doneSessionId ?? ctx?.sessionId;
        updateMessage(aiMessageId, { status: 'done' });
        setStreaming(false);

        if (!sessionId && resolvedSessionId) {
          addSession({
            sessionId: resolvedSessionId,
            title: text.slice(0, 50),
            model,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
          initSession(resolvedSessionId);
          if (ctx) {
            ctx.sessionId = resolvedSessionId;
          }
        }
        // 保留 streamCtx 到工具执行完成前也可，但 done 后清空引用的 abort；
        // tool 审批可能依赖 messages 中的 toolCalls，streamCtx 仅作加速路径。
        aiStreamRuntime.setContext(ctx ? { ...ctx, sessionId: resolvedSessionId } : null);
        // 流结束后不再持有 AbortController。
      };

      const requestTerminal = getActiveTerminalSnapshot();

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

      const runStream = async () => {
        const customModels = useAiStore.getState().customModels;
        let chatModel = model;
        let modelSource: 'platform' | 'custom' = 'platform';
        let protocol: string | undefined;
        let baseUrl: string | undefined;
        let profileId: string | undefined;
        let upstreamApiKey: string | undefined;

        if (isCustomModelSelection(model)) {
          profileId = customProfileIdFromSelection(model) ?? undefined;
          const profile = customModels.find((item) => item.profileId === profileId);
          if (!profile) {
            throw new Error('所选自定义模型不存在，请在设置中重新添加');
          }
          if (!profile.hasApiKey) {
            throw new Error('该自定义模型未配置 API Key，请在设置中填写');
          }
          modelSource = 'custom';
          chatModel = profile.modelId;
          protocol = profile.protocol;
          baseUrl = profile.baseUrl;
          upstreamApiKey = await getAiModelApiKey(profile.profileId);
        }

        await chatStream(
          {
            sessionId,
            message: text,
            model: chatModel,
            modelSource,
            protocol,
            baseUrl,
            profileId,
            upstreamApiKey,
            context,
          },
          (rawChunk: AiStreamChunk) => {
            // 已被替换/中止的流：忽略迟到 chunk。
            if (aiStreamRuntime.getAbortSignal() !== abortController.signal) {
              return;
            }

            const chunk = normalizeStreamChunk(rawChunk);
            const streamCtx = aiStreamRuntime.getContext();

            if (chunk.sessionId && streamCtx) {
              if (!streamCtx.sessionId) {
                streamCtx.sessionId = chunk.sessionId;
              }
              // 尽早绑定会话：中途点「新建」后仍能把半截回复缓存到该 session 下回看。
              ensureSessionBound(chunk.sessionId, text);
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

              // auto-approve：客户端目标立即执行，不单等 tool_status。
              if (!requiresApproval) {
                const currentSessionId = streamCtx?.sessionId ?? sessionId;
                if (currentSessionId) {
                  startClientTerminalTool(tc, currentSessionId, aiMessageId, toolCalls);
                }
              }
            } else if (chunk.type === 'tool_status' && chunk.toolCallId) {
              const tc = toolCalls.find(
                (t) => t.toolCallId === chunk.toolCallId || t.id === chunk.toolCallId
              );
              if (tc && chunk.status) {
                tc.status = chunk.status;
                updateMessage(aiMessageId, { toolCalls: [...toolCalls] });
                const currentSessionId = streamCtx?.sessionId ?? sessionId;
                if (chunk.status === 'running' && currentSessionId) {
                  startClientTerminalTool(tc, currentSessionId, aiMessageId, toolCalls);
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
        );

        if (
          aiStreamRuntime.getAbortSignal() === abortController.signal &&
          useAiStore.getState().isStreaming
        ) {
          onDone();
        }
      };

      void runStream().catch((err: Error) => {
        if (err.name === 'AbortError') {
          // 被新流替换：忽略；用户停止/切会话：runtime 已 finalize。
          const currentSignal = aiStreamRuntime.getAbortSignal();
          if (currentSignal && currentSignal !== abortController.signal) {
            return;
          }
          if (useAiStore.getState().isStreaming) {
            aiStreamRuntime.abortActive({ finalize: true, reason: 'stop' });
          }
          return;
        }
        if (aiStreamRuntime.getAbortSignal() === abortController.signal) {
          const errorMessage = isNetworkApiError(err)
            ? AI_SERVICE_UNAVAILABLE_MESSAGE
            : err.message || '请求失败';
          if (isNetworkApiError(err)) {
            markAiServiceUnavailable(errorMessage);
          }
          handleStreamError(aiMessageId, errorMessage);
        }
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
      ensureSessionBound,
      handleStreamError,
      markAiServiceUnavailable,
      startClientTerminalTool,
    ]
  );

  return {
    handleSend,
    handleStop,
    handleToolAction,
    isStreaming,
    activeSessionId,
    model,
    activeConnection: activeTerminal
      ? {
          connectionId: activeTerminal.connectionId,
          name: activeTerminal.connectionName,
          host: activeTerminal.host,
        }
      : null,
  };
}
