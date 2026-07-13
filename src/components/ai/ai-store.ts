import { create } from 'zustand';
import type {
  AiMessage,
  AiSession,
  PlatformAiModel,
  SessionMessage,
  SessionToolCall,
  ToolCall,
} from './ai-types';
import { getPlatformModels, getSessionDetail } from './ai-api';
import { listAiModelProfiles, type AiModelProfile } from './ai-model-profile-api';
import {
  AI_SELECTED_MODEL_STORAGE_KEY,
  DEFAULT_AI_MODEL,
} from '../../shared/config/runtime-defaults';
import { aiStreamRuntime } from './ai-stream-runtime';

/** 选中值：平台 model_key，或 custom:{profileId} */
export function isCustomModelSelection(model: string): boolean {
  return model.startsWith('custom:');
}

export function customProfileIdFromSelection(model: string): string | null {
  if (!isCustomModelSelection(model)) return null;
  return model.slice('custom:'.length) || null;
}

export function toCustomModelSelection(profileId: string): string {
  return `custom:${profileId}`;
}

function readStoredModelKey(): string {
  try {
    const value = localStorage.getItem(AI_SELECTED_MODEL_STORAGE_KEY);
    if (value && value.trim()) return value.trim();
  } catch {
    // 忽略无 localStorage 环境
  }
  return DEFAULT_AI_MODEL;
}

function persistModelKey(modelKey: string): void {
  try {
    localStorage.setItem(AI_SELECTED_MODEL_STORAGE_KEY, modelKey);
  } catch {
    // 忽略无 localStorage 环境
  }
}

interface AiState {
  /** 所有会话列表 */
  sessions: AiSession[];
  /** 当前活跃会话 ID */
  activeSessionId: string | null;
  /** 当前会话的消息列表 */
  messages: AiMessage[];
  /** 是否正在等待 AI 响应 */
  isStreaming: boolean;
  /** 当前选择：平台 model_key 或 custom:{profileId} */
  model: string;
  /** 平台模型目录 */
  platformModels: PlatformAiModel[];
  /** 平台模型目录是否已加载过 */
  platformModelsLoaded: boolean;
  /** 平台模型目录加载错误 */
  platformModelsError: string | null;
  /** 本地自定义模型 */
  customModels: AiModelProfile[];
  /** 本地自定义模型是否已加载过（成功或失败均会置 true） */
  customModelsLoaded: boolean;
  /** 本地自定义模型加载错误；失败时不覆盖已有列表 */
  customModelsError: string | null;
  /** 会话详情加载错误（空消息 + 错误提示） */
  sessionDetailError: string | null;
  /**
   * 本地会话消息缓存。
   * 流式中途切走时，半截回复往往尚未完整落库；返回历史时用缓存兜底。
   */
  sessionMessagesCache: Record<string, AiMessage[]>;

  // ---- 会话操作 ----
  setSessions: (sessions: AiSession[]) => void;
  setActiveSession: (sessionId: string | null) => void;
  loadSessionDetail: (sessionId: string) => Promise<void>;
  addSession: (session: AiSession) => void;
  initSession: (sessionId: string) => void;
  removeSession: (sessionId: string) => void;
  /** 流式过程中尽早绑定 sessionId，便于中断后缓存与回看 */
  ensureSessionBound: (sessionId: string, titleHint?: string) => void;

  // ---- 消息操作 ----
  setMessages: (messages: AiMessage[]) => void;
  addMessage: (message: AiMessage) => void;
  updateMessage: (
    messageId: string,
    updates: Partial<AiMessage> | ((msg: AiMessage) => Partial<AiMessage>)
  ) => void;

  // ---- 流式状态 ----
  setStreaming: (streaming: boolean) => void;
  setModel: (model: string) => void;
  loadPlatformModels: () => Promise<void>;
  loadCustomModels: () => Promise<void>;
  markAiServiceUnavailable: (message: string) => void;
  clearSessionDetailError: () => void;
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

function getMessageTextLength(message: AiMessage): number {
  const contentLen = message.content.reduce(
    (sum, part) => sum + ('text' in part ? part.text.length : 0),
    0
  );
  const thinkingLen = message.thinking?.length ?? 0;
  const toolLen = (message.toolCalls ?? []).reduce(
    (sum, tool) => sum + (tool.result?.length ?? 0) + (tool.arguments?.length ?? 0),
    0
  );
  return contentLen + thinkingLen + toolLen;
}

function getTimelineWeight(messages: AiMessage[]): number {
  return messages.reduce((sum, message) => sum + 100 + getMessageTextLength(message), 0);
}

/** 本地半截流是否比服务端历史更完整（用于中断后回看）。 */
function isLocalTimelineRicher(local: AiMessage[], server: AiMessage[]): boolean {
  if (local.length === 0) return false;
  if (server.length === 0) return true;

  const localAssistant = local.some(
    (message) =>
      message.role === 'assistant' &&
      (getMessageTextLength(message) > 0 || (message.toolCalls?.length ?? 0) > 0)
  );
  const serverAssistant = server.some(
    (message) =>
      message.role === 'assistant' &&
      (getMessageTextLength(message) > 0 || (message.toolCalls?.length ?? 0) > 0)
  );
  if (localAssistant && !serverAssistant) return true;

  return getTimelineWeight(local) > getTimelineWeight(server);
}

function extractTitleHint(messages: AiMessage[]): string {
  const firstUser = messages.find((message) => message.role === 'user');
  if (!firstUser) return '新对话';
  const text = firstUser.content
    .map((part) => ('text' in part ? part.text : ''))
    .join('')
    .trim();
  return text.slice(0, 50) || '新对话';
}

function abortStreamForSessionChange(): void {
  aiStreamRuntime.abortActive({ finalize: true, reason: 'session-switch' });
}

/**
 * 离开当前会话前：先 finalize 流，再把消息写入本地缓存。
 * sessionId 优先用 store.activeSessionId，其次用流上下文里的 sessionId。
 */
function persistCurrentSessionSnapshot(
  get: () => AiState,
  set: (partial: Partial<AiState> | ((state: AiState) => Partial<AiState>)) => void
): void {
  const streamSessionId = aiStreamRuntime.getContext()?.sessionId;
  // 注意：必须在 abort 前读出 sessionId（abort 会清空 streamCtx）
  const sessionIdBeforeAbort = get().activeSessionId ?? streamSessionId ?? null;

  abortStreamForSessionChange();

  const state = get();
  const sessionId = sessionIdBeforeAbort;
  if (!sessionId || state.messages.length === 0) return;

  const snapshot = state.messages.map((message) =>
    message.status === 'streaming' ? { ...message, status: 'done' as const } : message
  );

  const sessions = state.sessions.some((item) => item.sessionId === sessionId)
    ? state.sessions
    : [
        {
          sessionId,
          title: extractTitleHint(snapshot),
          model: state.model,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        ...state.sessions,
      ];

  set({
    sessions,
    sessionMessagesCache: {
      ...state.sessionMessagesCache,
      [sessionId]: snapshot,
    },
  });
}

export const useAiStore = create<AiState>()((set, get) => ({
  sessions: [],
  activeSessionId: null,
  messages: [],
  isStreaming: false,
  model: readStoredModelKey(),
  platformModels: [],
  platformModelsLoaded: false,
  platformModelsError: null,
  customModels: [],
  customModelsLoaded: false,
  customModelsError: null,
  sessionDetailError: null,
  sessionMessagesCache: {},

  setSessions: (sessions) => set({ sessions }),

  setActiveSession: (sessionId) => {
    persistCurrentSessionSnapshot(get, set);
    set({
      activeSessionId: sessionId,
      messages: sessionId ? (get().sessionMessagesCache[sessionId] ?? []) : [],
      isStreaming: false,
      sessionDetailError: null,
    });
  },

  loadSessionDetail: async (sessionId) => {
    persistCurrentSessionSnapshot(get, set);
    const loadToken = aiStreamRuntime.beginSessionLoad();
    const cached = get().sessionMessagesCache[sessionId] ?? [];

    // 先展示本地缓存，避免回看时空白只有问题、半截回答消失。
    set({
      activeSessionId: sessionId,
      messages: cached,
      isStreaming: false,
      sessionDetailError: null,
    });

    try {
      const detail = await getSessionDetail(sessionId);
      if (!aiStreamRuntime.isSessionLoadCurrent(loadToken) || get().activeSessionId !== sessionId) {
        return;
      }

      const historyToolCalls = detail.toolCalls ?? [];
      const usedToolCallIds = new Set<number>();
      const timeline: AiMessage[] = [];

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

      const latestCache = get().sessionMessagesCache[sessionId] ?? cached;
      const useLocal = isLocalTimelineRicher(latestCache, timeline);
      const nextMessages = useLocal ? latestCache : timeline;

      const nextCache = { ...get().sessionMessagesCache };
      if (useLocal) {
        nextCache[sessionId] = latestCache;
      } else {
        // 服务端已更完整，清掉本地兜底，避免长期偏离权威历史。
        delete nextCache[sessionId];
      }

      set({
        messages: nextMessages,
        model: detail.model || get().model,
        sessionDetailError: null,
        sessionMessagesCache: nextCache,
      });
    } catch (err) {
      if (!aiStreamRuntime.isSessionLoadCurrent(loadToken) || get().activeSessionId !== sessionId) {
        return;
      }
      // 有本地缓存时保留缓存，仅附加错误提示。
      if ((get().sessionMessagesCache[sessionId] ?? cached).length > 0) {
        set({
          messages: get().sessionMessagesCache[sessionId] ?? cached,
          sessionDetailError: null,
        });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      set({
        messages: [],
        sessionDetailError: `加载会话失败：${message}`,
      });
    }
  },

  addSession: (session) => {
    if (get().sessions.some((item) => item.sessionId === session.sessionId)) {
      return;
    }
    set({ sessions: [session, ...get().sessions] });
  },

  initSession: (sessionId) => {
    set({ activeSessionId: sessionId, sessionDetailError: null });
  },

  ensureSessionBound: (sessionId, titleHint) => {
    const state = get();
    const hasSession = state.sessions.some((item) => item.sessionId === sessionId);
    const sessions = hasSession
      ? state.sessions
      : [
          {
            sessionId,
            title: (titleHint ?? '新对话').slice(0, 50) || '新对话',
            model: state.model,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          ...state.sessions,
        ];

    set({
      sessions,
      activeSessionId: state.activeSessionId ?? sessionId,
      sessionDetailError: null,
    });
  },

  removeSession: (sessionId) => {
    const { sessions, activeSessionId, sessionMessagesCache } = get();
    const remaining = sessions.filter((s) => s.sessionId !== sessionId);
    const nextCache = { ...sessionMessagesCache };
    delete nextCache[sessionId];

    if (activeSessionId === sessionId) {
      abortStreamForSessionChange();
      set({
        sessions: remaining,
        activeSessionId: null,
        messages: [],
        isStreaming: false,
        sessionDetailError: null,
        sessionMessagesCache: nextCache,
      });
    } else {
      set({ sessions: remaining, sessionMessagesCache: nextCache });
    }
  },

  setMessages: (messages) => set({ messages }),

  addMessage: (message) => {
    set({ messages: [...get().messages, message], sessionDetailError: null });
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

  setModel: (model) => {
    persistModelKey(model);
    set({ model });
  },

  loadPlatformModels: async () => {
    try {
      const items = await getPlatformModels();
      const list = Array.isArray(items) ? items : [];
      const current = get().model;
      const customModels = get().customModels;
      const customPending = isCustomModelSelection(current) && !get().customModelsLoaded;
      const customOk =
        isCustomModelSelection(current) &&
        customModels.some((item) => item.profileId === customProfileIdFromSelection(current));
      const stillValid =
        list.some((item) => item.modelKey === current) || customOk || customPending;
      const defaultModel =
        list.find((item) => item.isDefault)?.modelKey ?? list[0]?.modelKey ?? DEFAULT_AI_MODEL;
      const nextModel = stillValid ? current : defaultModel;
      if (nextModel !== current) {
        persistModelKey(nextModel);
      }
      set({
        platformModels: list,
        platformModelsLoaded: true,
        platformModelsError: null,
        model: nextModel,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '加载平台模型失败';
      set({
        platformModelsLoaded: true,
        platformModelsError: message,
      });
    }
  },

  loadCustomModels: async () => {
    try {
      const list = await listAiModelProfiles();
      const current = get().model;
      let nextModel = current;
      if (isCustomModelSelection(current)) {
        const profileId = customProfileIdFromSelection(current);
        const exists = list.some((item) => item.profileId === profileId);
        if (!exists) {
          const fallback =
            get().platformModels.find((item) => item.isDefault)?.modelKey ??
            get().platformModels[0]?.modelKey ??
            DEFAULT_AI_MODEL;
          nextModel = fallback;
          persistModelKey(nextModel);
        }
      }
      set({
        customModels: list,
        customModelsLoaded: true,
        customModelsError: null,
        model: nextModel,
      });
    } catch (error) {
      // 失败不覆盖已有列表，避免瞬时错误清空自定义模型选择
      const message = error instanceof Error ? error.message : '加载自定义模型失败';
      set({ customModelsLoaded: true, customModelsError: message });
    }
  },

  markAiServiceUnavailable: (message) => {
    set({
      platformModelsLoaded: true,
      platformModelsError: message,
    });
  },

  clearSessionDetailError: () => set({ sessionDetailError: null }),
}));

// 注入 store bridge，供流运行时在 abort 时写回状态（避免循环 import 直接依赖）。
aiStreamRuntime.registerStoreBridge({
  setStreaming: (isStreaming) => useAiStore.getState().setStreaming(isStreaming),
  updateMessage: (messageId, updates) => useAiStore.getState().updateMessage(messageId, updates),
});
