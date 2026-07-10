import type { ApiResponse } from '../types';
import { DEFAULT_API_BASE_URL } from '../config/runtime-defaults';

export const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? DEFAULT_API_BASE_URL;

/** 后端统一成功响应码 */
const SUCCESS_CODE = '000000';

/** API 请求失败时抛出的统一错误。 */
export class ApiError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
  }
}

/**
 * 尝试从非统一响应中提取错误信息。
 * SSE 接口在校验失败时可能返回 JSON 或纯文本，不能按 ApiResponse 解析。
 */
async function extractResponseErrorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.clone().json()) as unknown;
    if (typeof body === 'object' && body !== null) {
      const record = body as Record<string, unknown>;
      if (typeof record.message === 'string') return record.message;
      if (typeof record.data === 'object' && record.data !== null) {
        const data = record.data as Record<string, unknown>;
        if (typeof data.message === 'string') return data.message;
      }
    }
  } catch {
    // 非 JSON 响应继续尝试纯文本。
  }

  try {
    const text = await res.text();
    if (text.trim()) return text.trim();
  } catch {
    // 读取失败时回退到 HTTP 状态。
  }

  return `HTTP ${res.status}`;
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${url}`, {
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    ...options,
  });

  if (!res.ok) {
    throw new ApiError(String(res.status), `HTTP ${res.status}: ${res.statusText}`);
  }

  const json = (await res.json()) as ApiResponse<T>;

  if (json.code !== SUCCESS_CODE) {
    throw new ApiError(json.code, json.message);
  }

  return json.data;
}

export function get<T>(url: string): Promise<T> {
  return request<T>(url);
}

export function post<T>(url: string, body?: unknown): Promise<T> {
  return request<T>(url, {
    method: 'POST',
    body: body ? JSON.stringify(body) : undefined,
  });
}

export function del<T>(url: string): Promise<T> {
  return request<T>(url, { method: 'DELETE' });
}

export async function postEventStream(
  url: string,
  body: unknown,
  onData: (data: string) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(`${BASE_URL}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    throw new ApiError(String(res.status), await extractResponseErrorMessage(res));
  }

  const contentType = res.headers.get('content-type') ?? '';
  if (!contentType.includes('text/event-stream')) {
    throw new ApiError('INVALID_EVENT_STREAM', await extractResponseErrorMessage(res));
  }

  const reader = res.body?.getReader();
  if (!reader) throw new ApiError('NO_RESPONSE_BODY', 'No response body');

  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;

      buffer += decoder.decode(result.value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return;
        if (data) onData(data);
      }
    }

    if (buffer.trim()) {
      const line = buffer.trim();
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (data && data !== '[DONE]') onData(data);
    }
  } finally {
    reader.releaseLock();
  }
}
