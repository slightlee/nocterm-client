import type { TerminalEnvironment } from '../terminal/terminal-types';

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
  /** 后端 toolCallId（用于 tool-action 回传） */
  toolCallId?: string;
  /** 工具名称，如 execute_command */
  name: string;
  /** 工具参数（JSON 字符串） */
  arguments: string;
  /** 人类可读描述 */
  description?: string;
  /** 风险等级 */
  riskLevel?: 'low' | 'medium' | 'high';
  /** 是否需要用户确认 */
  requiresApproval?: boolean;
  /** 执行模式 */
  expectedMode?: 'oneshot' | 'interactive' | 'long_running' | 'shell_state_mutation' | 'unknown';
  /** 审批强度 */
  approvalStrength?:
    | 'auto'
    | 'normal_confirm'
    | 'strong_confirm'
    | 'type_command_confirm'
    | 'blocked';
  /** 生效策略说明 */
  policySummary?: string;
  /** 工具执行目标 */
  executionTarget?: 'remote_terminal' | 'local_terminal';
  targetConnectionName?: string;
  targetHost?: string;
  targetCwd?: string;
  /** 工具调用生成时绑定的连接 ID，审批时必须使用该目标，避免 Tab 切换误发 */
  targetConnectionId?: string;
  /** 工具调用生成时绑定的终端 ID */
  targetTerminalId?: string;
  /** 执行结果，tool_result 类型消息填充 */
  result?: string;
  exitCode?: number | null;
  durationMs?: number;
  truncated?: boolean;
  redacted?: boolean;
  timedOut?: boolean;
  degraded?: boolean;
  protocolVersion?: string;
  /** 执行状态 */
  status:
    | 'pending'
    | 'running'
    | 'success'
    | 'error'
    | 'timeout'
    | 'cancelled'
    | 'rejected'
    | 'blocked'
    | 'expired';
  /** 流式到达顺序，用于与 text 交错排列 */
  order?: number;
}

/** AI 消息 */
export interface AiMessage {
  id: string;
  role: MessageRole;
  /** 消息内容（文本与图片混合，UI 展示用） */
  content: ContentPart[];
  /** 流式文本分段（用于与 toolCalls 交错渲染） */
  streamChunks?: { text: string; order: number }[];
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
export type StreamChunkType =
  | 'thinking'
  | 'text'
  | 'tool_call'
  | 'tool_status'
  | 'tool_output'
  | 'tool_result'
  | 'error'
  | 'done';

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
  /** 工具调用 ID（tool_call / tool_result 类型） */
  toolCallId?: string;
  /** 风险等级（tool_call 类型） */
  riskLevel?: 'low' | 'medium' | 'high';
  /** 是否需要用户确认（tool_call 类型） */
  requiresApproval?: boolean;
  expectedMode?: ToolCall['expectedMode'];
  approvalStrength?: ToolCall['approvalStrength'];
  policySummary?: string;
  /** 工具执行目标（tool_call 类型） */
  executionTarget?: 'remote_terminal' | 'local_terminal';
  targetConnectionName?: string;
  targetHost?: string;
  targetCwd?: string;
  /** 人类可读描述（tool_call 类型） */
  description?: string;
  /** 工具结果状态（tool_result 类型扩展） */
  status?:
    | 'pending'
    | 'running'
    | 'success'
    | 'error'
    | 'timeout'
    | 'cancelled'
    | 'rejected'
    | 'blocked'
    | 'expired';
  exitCode?: number | null;
  durationMs?: number;
  truncated?: boolean;
  redacted?: boolean;
  timedOut?: boolean;
  degraded?: boolean;
  protocolVersion?: string;
}

/** 工具确认响应 */
export type ToolConfirmAction = 'approve' | 'reject' | 'cancel';

/** 工具审批请求（POST /ai/tool-actions） */
export interface ToolActionRequest {
  sessionId: string;
  toolCallId: string;
  action: 'approve' | 'reject' | 'cancel';
}

/** 客户端工具执行结果 */
export interface ToolResultRequest {
  sessionId: string;
  toolCallId: string;
  status: 'success' | 'error' | 'timeout' | 'cancelled';
  connectionId?: string;
  terminalId?: string;
  executionTarget?: 'remote_terminal' | 'local_terminal';
  result?: string;
  exitCode?: number | null;
  durationMs?: number;
  truncated?: boolean;
  redacted?: boolean;
  timedOut?: boolean;
  degraded?: boolean;
  protocolVersion?: string;
  error?: string;
}

// ====== API 请求/响应 ======

/** 对话上下文（对应后端 AiContextDTO） */
export interface AiContext {
  /** 来源终端的连接 ID */
  connectionId?: string;
  /** 来源终端连接名 */
  connectionName?: string;
  /** 来源终端主机 */
  host?: string;
  /** 终端 ID（用于终端展示 AI 执行结果） */
  terminalId?: string;
  /** 当前终端执行目标 */
  executionTarget?: 'remote_terminal' | 'local_terminal';
  /** 当前工作目录 */
  cwd?: string;
  /** AI 命令规划环境 */
  terminalEnvironment?: TerminalEnvironment;
  /** 终端选中的文本 */
  terminalOutput?: string;
  /** 终端上下文来源 */
  terminalOutputSource?: string;
  /** 终端上下文是否被截断 */
  contextTruncated?: boolean;
  /** 终端上下文是否被脱敏 */
  contextRedacted?: boolean;
  /** 终端上下文最大长度 */
  contextMaxChars?: number;
}

/** 平台模型目录项（对应后端 AiPlatformModelDTO，不含上游真实 model id） */
export interface PlatformAiModel {
  modelKey: string;
  displayName: string;
  description?: string;
  provider?: string;
  supportsTools?: boolean;
  isDefault?: boolean;
}

/** 发送消息请求（对应后端 AiChatReqDTO） */
export interface ChatRequest {
  /** 会话 ID（可选，不传则新建会话） */
  sessionId?: string;
  /** 用户消息 */
  message: string;
  /** 对话上下文 */
  context?: AiContext;
  /**
   * 模型标识：
   * - 平台：model_key（如 nocterm-default）
   * - 自定义：上游 modelId
   * - 兼容：provider/model
   */
  model: string;
  /** platform | custom，缺省按平台解析 */
  modelSource?: 'platform' | 'custom';
  /** 自定义协议：openai_compatible | anthropic */
  protocol?: string;
  /** 自定义上游 base URL */
  baseUrl?: string;
  /** 自定义 profile 本地 id（审计展示用，服务端可不落库） */
  profileId?: string;
  /** 仅内存传递：上游 API Key，由 http-client 写入 Header，不进 body */
  upstreamApiKey?: string;
}

export interface AiContextDraft {
  terminalOutput?: string;
  terminalOutputSource?: string;
  contextTruncated?: boolean;
  contextRedacted?: boolean;
  contextMaxChars?: number;
}

// ====== 会话详情 ======

/** 会话消息（历史详情用，不含 thinking/toolCalls 等流式字段） */
export interface SessionMessage {
  id: number;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  createdAt: string;
}

/** 历史工具调用（对应后端 AiToolCallDTO） */
export interface SessionToolCall {
  id: number;
  toolCallId?: string;
  toolName: string;
  arguments?: string;
  riskLevel?: ToolCall['riskLevel'];
  requiresApproval?: boolean;
  expectedMode?: ToolCall['expectedMode'];
  approvalStrength?: ToolCall['approvalStrength'];
  policySummary?: string;
  connectionId?: string;
  connectionName?: string;
  host?: string;
  terminalId?: string;
  executionTarget?: ToolCall['executionTarget'];
  targetCwd?: string;
  platform?: string;
  shell?: string;
  environment?: string;
  result?: string;
  exitCode?: number | null;
  durationMs?: number;
  truncated?: boolean;
  redacted?: boolean;
  timedOut?: boolean;
  degraded?: boolean;
  protocolVersion?: string;
  terminalIntegrationStatus?: string;
  degradationReason?: string;
  contextTruncated?: boolean;
  contextRedacted?: boolean;
  status?: ToolCall['status'];
  error?: string;
  startedAt?: string;
  finishedAt?: string;
  createdAt?: string;
}

/** 会话详情（对应后端 AiSessionDetailDTO） */
export interface AiSessionDetail {
  sessionId: string;
  title: string;
  model: string;
  createdAt: string;
  updatedAt: string;
  messages: SessionMessage[];
  toolCalls?: SessionToolCall[];
}
