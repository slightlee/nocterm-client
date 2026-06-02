import { BASE_URL, del, get } from '../../shared/api/http-client';
import type { AiSession, AiStreamChunk, ChatRequest } from './ai-types';

/** 发送消息，返回 SSE 流 */
export async function chatStream(
  request: ChatRequest,
  onChunk: (chunk: AiStreamChunk) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(`${BASE_URL}/ai/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${res.statusText}`);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error('No response body');

  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const data = line.slice(6).trim();
        if (data === '[DONE]') return;

        try {
          const chunk = JSON.parse(data) as AiStreamChunk;
          onChunk(chunk);
        } catch {
          // 忽略解析错误
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/** 获取会话列表 */
export function getSessions(): Promise<AiSession[]> {
  return get<AiSession[]>('/ai/sessions');
}

/** 删除会话 */
export function deleteSession(sessionId: string): Promise<void> {
  return del<void>(`/ai/sessions/${sessionId}`);
}
