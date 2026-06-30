import { BASE_URL, del, get, post } from '../../shared/api/http-client';
import type {
  AiSession,
  AiSessionDetail,
  AiStreamChunk,
  ChatRequest,
  ToolActionRequest,
  ToolResultRequest,
} from './ai-types';

/**
 * 尝试从响应体中提取错误信息。
 * 兼容后端返回的 { message } / { data: { message } } / 纯文本等格式。
 */
async function extractErrorMessage(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body === 'object' && body !== null) {
      return (body.message as string) ?? `HTTP ${res.status}`;
    }
  } catch {
    // 非 JSON 响应
  }
  return `HTTP ${res.status}`;
}

/** 发送消息，返回 SSE 流 */
export async function chatStream(
  request: ChatRequest,
  onChunk: (chunk: AiStreamChunk) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(`${BASE_URL}/api/v1/ai/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  });

  // HTTP 错误：尝试从响应体提取错误信息
  if (!res.ok) {
    throw new Error(await extractErrorMessage(res));
  }

  // HTTP 200 但不是 SSE 流（如参数校验错误直接返回 JSON）
  const contentType = res.headers.get('content-type') ?? '';
  if (!contentType.includes('text/event-stream')) {
    const msg = await extractErrorMessage(res);
    throw new Error(msg);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error('No response body');

  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      // SSE 是长连接，不设单次读取超时
      // 后端通过心跳 (:keepalive) 保持连接，浏览器原生管理超时
      const result = await reader.read();
      if (result.done) break;

      buffer += decoder.decode(result.value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return;
        if (!data) continue;

        try {
          onChunk(JSON.parse(data) as AiStreamChunk);
        } catch {
          // 忽略无法解析的行
        }
      }
    }

    // 流结束，处理 buffer 中剩余数据
    if (buffer.trim()) {
      const line = buffer.trim();
      if (line.startsWith('data:')) {
        const data = line.slice(5).trim();
        if (data && data !== '[DONE]') {
          try {
            onChunk(JSON.parse(data) as AiStreamChunk);
          } catch {
            // 忽略
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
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
