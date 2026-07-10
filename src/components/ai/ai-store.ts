import { create } from 'zustand';
import type { AiMessage, AiSession, SessionMessage, SessionToolCall, ToolCall } from './ai-types';
import { getSessionDetail } from './ai-api';
import { DEFAULT_AI_MODEL } from '../../shared/config/runtime-defaults';

interface AiState {
  /** 所有会话列表 */
  sessions: AiSession[];
  /** 当前活跃会话 ID */
  activeSessionId: string | null;
  /** 当前会话的消息列表 */
  messages: AiMessage[];
  /** 是否正在等待 AI 响应 */
  isStreaming: boolean;
  /** 当前选择的模型标识 */
  model: string;

  // ---- 会话操作 ----
  /** 加载会话列表 */
  setSessions: (sessions: AiSession[]) => void;
  /** 切换当前会话（清空消息，新建会话用） */
  setActiveSession: (sessionId: string | null) => void;
  /** 加载会话详情（含历史消息） */
  loadSessionDetail: (sessionId: string) => Promise<void>;
  /** 添加新会话 */
  addSession: (session: AiSession) => void;
  /** 初始化会话 ID（不清空消息，用于首个会话创建） */
  initSession: (sessionId: string) => void;
  /** 删除会话 */
  removeSession: (sessionId: string) => void;

  // ---- 消息操作 ----
  /** 设置当前会话消息 */
  setMessages: (messages: AiMessage[]) => void;
  /** 添加消息 */
  addMessage: (message: AiMessage) => void;
  /** 更新消息（用于流式追加内容） */
  updateMessage: (
    messageId: string,
    updates: Partial<AiMessage> | ((msg: AiMessage) => Partial<AiMessage>)
  ) => void;

  // ---- 流式状态 ----
  setStreaming: (streaming: boolean) => void;
  // ---- 模型 ----
  setModel: (model: string) => void;
}

function isInternalToolMessage(message: SessionMessage): boolean {
  return (
    (message.role === 'assistant' && message.content.startsWith('tool_call:')) ||
    message.role === 'tool'
  );
}

function toTimestamp(value?: string): number {
  if (!value) return Date.now();
  const normalized = value.includes('T') ? value : value.replace(' ', 'T');
  const timestamp = new Date(normalized).getTime();
  return Number.isNaN(timestamp) ? Date.now() : timestamp;
}

function parseToolCallMessage(content: string): { toolName: string; arguments: string } | null {
  const prefix = 'tool_call:';
  if (!content.startsWith(prefix)) return null;

  const payload = content.slice(prefix.length);
  const separatorIndex = payload.indexOf(':');
  if (separatorIndex <= 0) return null;

  return {
    toolName: payload.slice(0, separatorIndex),
    arguments: payload.slice(separatorIndex + 1),
  };
}

function findMatchingToolCall(
  message: SessionMessage,
  toolCalls: SessionToolCall[],
  usedToolCallIds: Set<number>
): SessionToolCall | null {
  const parsed = parseToolCallMessage(message.content);
  if (!parsed) return null;

  return (
    toolCalls.find(
      (item) =>
        !usedToolCallIds.has(item.id) &&
        item.toolName === parsed.toolName &&
        (item.arguments ?? '') === parsed.arguments
    ) ?? null
  );
}

function toHistoryToolCall(item: SessionToolCall, order: number): ToolCall {
  return {
    id: `history-tool-${item.id}`,
    toolCallId: item.toolCallId,
    name: item.toolName,
    arguments: item.arguments ?? '{}',
    riskLevel: item.riskLevel,
    requiresApproval: item.requiresApproval,
    expectedMode: item.expectedMode,
    approvalStrength: item.approvalStrength,
    policySummary: item.policySummary,
    executionTarget: item.executionTarget,
    targetConnectionId: item.connectionId,
    targetTerminalId: item.terminalId,
    targetConnectionName: item.connectionName,
    targetHost: item.host,
    targetCwd: item.targetCwd,
    result: item.result ?? item.error,
    exitCode: item.exitCode,
    durationMs: item.durationMs,
    truncated: item.truncated,
    redacted: item.redacted,
    timedOut: item.timedOut,
    degraded: item.degraded,
    protocolVersion: item.protocolVersion,
    status: item.status ?? 'success',
    order,
  };
}

function getToolCallTimestamp(item: SessionToolCall): number {
  return toTimestamp(item.createdAt ?? item.startedAt ?? item.finishedAt);
}

export const useAiStore = create<AiState>()((set, get) => ({
  sessions: [],
  activeSessionId: null,
  messages: [],
  isStreaming: false,
  model: DEFAULT_AI_MODEL,

  setSessions: (sessions) => set({ sessions }),

  setActiveSession: (sessionId) => {
    set({ activeSessionId: sessionId, messages: [], isStreaming: false });
  },

  loadSessionDetail: async (sessionId) => {
    set({ activeSessionId: sessionId, messages: [], isStreaming: false });
    try {
      const detail = await getSessionDetail(sessionId);
      const historyToolCalls = detail.toolCalls ?? [];
      const usedToolCallIds = new Set<number>();
      const timeline: AiMessage[] = [];

      // 后端 messages 是历史回放的权威顺序：只把内部 tool_call 文本替换成工具卡片。
      for (const [order, m] of (detail.messages ?? []).entries()) {
        if (m.role === 'tool') continue;

        const matchedToolCall = findMatchingToolCall(m, historyToolCalls, usedToolCallIds);
        if (matchedToolCall) {
          usedToolCallIds.add(matchedToolCall.id);
          timeline.push({
            id: `history-tool-${matchedToolCall.id}`,
            role: 'assistant',
            content: [],
            toolCalls: [toHistoryToolCall(matchedToolCall, order)],
            status: 'done',
            createdAt: toTimestamp(m.createdAt),
          });
          continue;
        }

        if (isInternalToolMessage(m)) continue;

        timeline.push({
          id: String(m.id),
          role: m.role,
          content: [{ type: 'text', text: m.content }],
          status: 'done' as const,
          createdAt: toTimestamp(m.createdAt),
        });
      }

      for (const [index, item] of historyToolCalls.entries()) {
        if (usedToolCallIds.has(item.id)) continue;
        timeline.push({
          id: `history-tool-${item.id}`,
          role: 'assistant',
          content: [],
          toolCalls: [toHistoryToolCall(item, index)],
          status: 'done',
          createdAt: getToolCallTimestamp(item),
        });
      }

      set({ messages: timeline, model: detail.model || get().model });
    } catch {
      // 加载失败保持空消息列表
    }
  },

  addSession: (session) => {
    set({ sessions: [session, ...get().sessions] });
  },

  initSession: (sessionId) => {
    set({ activeSessionId: sessionId });
  },

  removeSession: (sessionId) => {
    const { sessions, activeSessionId } = get();
    const remaining = sessions.filter((s) => s.sessionId !== sessionId);

    if (activeSessionId === sessionId) {
      set({
        sessions: remaining,
        activeSessionId: null,
        messages: [],
        isStreaming: false,
      });
    } else {
      set({ sessions: remaining });
    }
  },

  setMessages: (messages) => set({ messages }),

  addMessage: (message) => {
    set({ messages: [...get().messages, message] });
  },

  updateMessage: (messageId, updates) => {
    set({
      messages: get().messages.map((m) => {
        if (m.id !== messageId) return m;
        const patch = typeof updates === 'function' ? updates(m) : updates;
        return { ...m, ...patch };
      }),
    });
  },

  setStreaming: (isStreaming) => set({ isStreaming }),

  setModel: (model) => set({ model }),
}));
