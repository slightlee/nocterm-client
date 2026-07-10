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
