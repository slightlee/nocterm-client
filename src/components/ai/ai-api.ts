import { del, get, post, postEventStream } from '../../shared/api/http-client';
import type {
  AiSession,
  AiSessionDetail,
  AiStreamChunk,
  ChatRequest,
  ToolActionRequest,
  ToolResultRequest,
} from './ai-types';

/** 发送消息，返回 SSE 流 */
export async function chatStream(
  request: ChatRequest,
  onChunk: (chunk: AiStreamChunk) => void,
  signal?: AbortSignal
): Promise<void> {
  return postEventStream(
    '/api/v1/ai/chat',
    request,
    (data) => {
      try {
        onChunk(JSON.parse(data) as AiStreamChunk);
      } catch {
        // 忽略无法解析的 SSE 数据行。
      }
    },
    signal
  );
}

/** 获取会话列表 */
export function getSessions(): Promise<AiSession[]> {
  return get<AiSession[]>('/api/v1/ai/sessions');
}

/** 获取会话详情（含消息列表） */
export function getSessionDetail(sessionId: string): Promise<AiSessionDetail> {
  return get<AiSessionDetail>(`/api/v1/ai/sessions/${sessionId}`);
}

/** 删除会话 */
export function deleteSession(sessionId: string): Promise<void> {
  return del<void>(`/api/v1/ai/sessions/${sessionId}`);
}

/** 提交工具审批结果 */
export function postToolAction(request: ToolActionRequest): Promise<void> {
  return post<void>('/api/v1/ai/tool-actions', request);
}

/** 提交客户端工具执行结果 */
export function postToolResult(request: ToolResultRequest): Promise<void> {
  return post<void>('/api/v1/ai/tool-results', request);
}
