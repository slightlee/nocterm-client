import { BASE_URL, del, get } from '../../shared/api/http-client';
import type { AiSession, AiStreamChunk, ChatRequest } from './ai-types';

/** 读取超时（ms），超时视为流中断 */
const READ_TIMEOUT = 10_000;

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

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${res.statusText}`);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error('No response body');

  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      // 带超时的读取
      const result = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('SSE read timeout')), READ_TIMEOUT)
        ),
      ]);

      if (result.done) break;

      buffer += decoder.decode(result.value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        console.log('[SSE] raw line:', line);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return;
        if (!data) continue;

        try {
          const chunk = JSON.parse(data) as AiStreamChunk;
          console.log('[SSE] parsed chunk:', chunk);
          onChunk(chunk);
        } catch (e) {
          console.warn('[SSE] parse error:', e, data);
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
            // ignore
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

/** 删除会话 */
export function deleteSession(sessionId: string): Promise<void> {
  return del<void>(`/api/v1/ai/sessions/${sessionId}`);
}
