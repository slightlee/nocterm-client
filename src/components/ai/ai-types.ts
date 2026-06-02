// ====== 消息 ======

/** 消息角色 */
export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

/** 消息状态 */
export type MessageStatus = 'sending' | 'streaming' | 'done' | 'error';

/** 文本内容 */
export interface TextPart {
  type: 'text';
  text: string;
}

/** 图片内容 */
export interface ImagePart {
  type: 'image';
  /** 图片 URL 或 base64 */
  url: string;
  mimeType?: string;
}

/** 消息内容（文本与图片混合） */
export type ContentPart = TextPart | ImagePart;

/** 工具调用 */
export interface ToolCall {
  id: string;
  /** 工具名称，如 execute_command、read_file */
  name: string;
  /** 工具参数（JSON 字符串） */
  arguments: string;
  /** 执行结果，tool_result 类型消息填充 */
  result?: string;
  /** 执行状态 */
  status: 'pending' | 'running' | 'success' | 'error' | 'rejected';
}

/** AI 消息 */
export interface AiMessage {
  id: string;
  role: MessageRole;
  /** 消息内容（文本与图片混合） */
  content: ContentPart[];
  status: MessageStatus;
  /** 工具调用列表（assistant 消息） */
  toolCalls?: ToolCall[];
  /** 关联的工具调用 ID（tool 角色消息） */
  toolCallId?: string;
  createdAt: number;
}

// ====== 会话 ======

/** AI 会话 */
export interface AiSession {
  sessionId: string;
  title: string;
  /** 关联的服务器连接 ID（可选，指定后 Agent 可操作该服务器） */
  connectionId?: string;
  messageCount: number;
  createdAt: number;
  updatedAt: number;
}

// ====== SSE 流式响应 ======

/** 流式块类型 */
export type StreamChunkType = 'thinking' | 'text' | 'tool_call' | 'tool_result' | 'error' | 'done';

/** 流式响应块 */
export interface AiStreamChunk {
  type: StreamChunkType;
  /** 文本内容（thinking / text 类型） */
  content?: string;
  /** 工具调用信息（tool_call 类型） */
  toolCall?: ToolCall;
  /** 工具执行结果（tool_result 类型） */
  toolCallId?: string;
  toolResult?: string;
  /** 错误信息（error 类型） */
  message?: string;
}

// ====== 工具确认 ======

/** 工具确认请求 */
export interface ToolConfirmRequest {
  toolCallId: string;
  toolName: string;
  /** 工具参数 */
  arguments: string;
  /** 目标服务器 */
  connectionName?: string;
  /** 风险等级 */
  riskLevel: 'low' | 'medium' | 'high';
}

/** 工具确认响应 */
export type ToolConfirmAction = 'approve' | 'reject';

// ====== API 请求/响应 ======

/** 发送消息请求 */
export interface ChatRequest {
  sessionId: string;
  /** 消息内容（文本与图片混合） */
  message: ContentPart[];
  /** 可选上下文（如终端选中文本） */
  context?: string;
}

/** 模型信息 */
export interface AiModel {
  id: string;
  name: string;
  provider: string;
}
