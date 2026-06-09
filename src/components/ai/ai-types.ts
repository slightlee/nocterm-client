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

/** 消息内容（文本与图片混合，UI 展示用） */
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
  /** 消息内容（文本与图片混合，UI 展示用） */
  content: ContentPart[];
  /** 思考过程（thinking 类型累积） */
  thinking?: string;
  status: MessageStatus;
  /** 工具调用列表（assistant 消息） */
  toolCalls?: ToolCall[];
  /** 关联的工具调用 ID（tool 角色消息） */
  toolCallId?: string;
  createdAt: number;
}

// ====== 会话 ======

/** AI 会话（对应后端 AiSessionDTO） */
export interface AiSession {
  sessionId: string;
  title: string;
  /** 模型标识 */
  model: string;
  createdAt: string;
  updatedAt: string;
}

// ====== SSE 流式响应 ======

/** 流式块类型 */
export type StreamChunkType = 'thinking' | 'text' | 'tool_call' | 'tool_result' | 'error' | 'done';

/** 流式响应块（对应后端 AiChatStreamChunk） */
export interface AiStreamChunk {
  /** 会话 ID */
  sessionId: string;
  type: StreamChunkType;
  /** 文本内容（thinking / text 类型）/ 工具调用参数（tool_call 类型）/ 错误信息（error 类型） */
  content?: string;
  /** 工具名称（tool_call 类型） */
  toolName?: string;
  /** 工具执行结果（tool_result 类型） */
  toolResult?: string;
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

/** 对话上下文（对应后端 AiContextDTO） */
export interface AiContext {
  /** 来源终端的连接 ID */
  connectionId?: string;
  /** 终端选中的文本 */
  terminalOutput?: string;
}

/** 发送消息请求（对应后端 AiChatReqDTO） */
export interface ChatRequest {
  /** 会话 ID（可选，不传则新建会话） */
  sessionId?: string;
  /** 用户消息 */
  message: string;
  /** 对话上下文 */
  context?: AiContext;
  /** 模型标识，格式 provider/model */
  model: string;
}

/** 模型信息 */
export interface AiModel {
  id: string;
  name: string;
  provider: string;
}
