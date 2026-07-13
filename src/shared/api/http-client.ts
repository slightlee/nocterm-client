import type { ApiResponse } from '../types';
import { DEFAULT_API_BASE_URL } from '../config/runtime-defaults';

function resolveApiBaseUrl(): string {
  const configuredUrl = import.meta.env.VITE_API_BASE_URL?.trim();
  return configuredUrl || DEFAULT_API_BASE_URL;
}

export const BASE_URL = resolveApiBaseUrl();

/** 后端统一成功响应码 */
const SUCCESS_CODE = '000000';
const SERVICE_NETWORK_ERROR_MESSAGE = `服务连接失败（${BASE_URL}）。请确认服务已启动，或检查服务地址`;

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
    const detail = text.trim();
    if (!detail) return '';
    if (detail.startsWith('<!DOCTYPE html') || detail.startsWith('<html')) {
      return `后端地址配置异常，当前请求落到了前端页面（${BASE_URL}）。请确认 API 地址指向 nocterm-server`;
    }
    return detail;
  } catch {
    // 读取失败时回退到 HTTP 状态。
  }

  return `HTTP ${res.status}`;
}

function toUserFacingError(err: unknown, fallback: string): Error {
  if (err instanceof ApiError) {
    if (err.code === '404') {
      return new ApiError(
        err.code,
        '接口不存在（404）。请确认已重启最新后端，并包含 /api/v1/ai/models/discover'
      );
    }
    if (
      err.code === '0' ||
      err.message.includes('Failed to fetch') ||
      err.message.includes('Load failed')
    ) {
      return new ApiError('NETWORK', SERVICE_NETWORK_ERROR_MESSAGE);
    }
    return err;
  }
  if (err instanceof TypeError) {
    // 浏览器/Tauri 网络失败常见为 Failed to fetch 或 Load failed。
    return new ApiError('NETWORK', SERVICE_NETWORK_ERROR_MESSAGE);
  }
  if (err instanceof Error && err.message.trim()) {
    return err;
  }
  return new Error(fallback);
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export function isNetworkApiError(err: unknown): boolean {
  return err instanceof ApiError && err.code === 'NETWORK';
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${url}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...options?.headers },
    });
  } catch (err) {
    throw toUserFacingError(err, '网络请求失败');
  }

  if (!res.ok) {
    const detail = await extractResponseErrorMessage(res);
    throw new ApiError(String(res.status), detail || `HTTP ${res.status}: ${res.statusText}`);
  }

  let json: ApiResponse<T>;
  try {
    json = (await res.json()) as ApiResponse<T>;
  } catch {
    throw new ApiError('INVALID_JSON', '后端返回了无法解析的响应');
  }

  if (json.code !== SUCCESS_CODE) {
    throw new ApiError(json.code, json.message || '请求失败');
  }

  return json.data;
}

/** 将任意异常转成可读中文提示（供 UI catch 使用） */
export function formatApiError(err: unknown, fallback = '请求失败'): string {
  return toUserFacingError(err, fallback).message;
}

export function get<T>(url: string): Promise<T> {
  return request<T>(url);
}

export function post<T>(
  url: string,
  body?: unknown,
  extraHeaders?: Record<string, string>
): Promise<T> {
  return request<T>(url, {
    method: 'POST',
    headers: extraHeaders,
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
  signal?: AbortSignal,
  extraHeaders?: Record<string, string>
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${url}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...extraHeaders,
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (isAbortError(err)) throw err;
    throw toUserFacingError(err, 'AI 服务连接失败');
  }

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
  } catch (err) {
    if (isAbortError(err)) throw err;
    throw toUserFacingError(err, 'AI 服务连接中断');
  } finally {
    reader.releaseLock();
  }
}
