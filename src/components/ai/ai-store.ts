import { create } from 'zustand';
import type { AiMessage, AiSession, SessionMessage } from './ai-types';
import { getSessionDetail } from './ai-api';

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
  setActiveSession: (sessionId: string) => void;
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

export const useAiStore = create<AiState>()((set, get) => ({
  sessions: [],
  activeSessionId: null,
  messages: [],
  isStreaming: false,
  model: 'anthropic/mimo-v2.5-pro',

  setSessions: (sessions) => set({ sessions }),

  setActiveSession: (sessionId) => {
    set({ activeSessionId: sessionId, messages: [], isStreaming: false });
  },

  loadSessionDetail: async (sessionId) => {
    set({ activeSessionId: sessionId, messages: [], isStreaming: false });
    try {
      const detail = await getSessionDetail(sessionId);
      // 后端消息 → 前端 AiMessage 格式
      const messages: AiMessage[] = (detail.messages ?? []).map((m: SessionMessage) => ({
        id: String(m.id),
        role: m.role,
        content: [{ type: 'text', text: m.content }],
        status: 'done' as const,
        createdAt: new Date(m.createdAt).getTime(),
      }));
      set({ messages, model: detail.model || get().model });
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
      const next = remaining[0] ?? null;
      set({
        sessions: remaining,
        activeSessionId: next?.sessionId ?? null,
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
