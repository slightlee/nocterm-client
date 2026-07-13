import type { AiModelProtocol } from './ai-model-profile-api';

/**
 * 协议推荐 Base URL（切换协议时，若当前为空白或另一协议默认值则替换）。
 */
export const PROTOCOL_DEFAULT_BASE_URL: Record<AiModelProtocol, string> = {
  openai_compatible: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
};

/** 表单占位：请按所选协议填写该协议的 API 根（两种协议的根路径可能不同）。 */
export const PROTOCOL_BASE_URL_PLACEHOLDER: Record<AiModelProtocol, string> = {
  openai_compatible: '该协议的 API 根，如 https://api.example.com/v1',
  anthropic: '该协议的 API 根，如 https://api.example.com 或 …/anthropic',
};

export function suggestedBaseUrlForProtocol(protocol: string): string {
  if (protocol === 'anthropic') return PROTOCOL_DEFAULT_BASE_URL.anthropic;
  return PROTOCOL_DEFAULT_BASE_URL.openai_compatible;
}

export function shouldReplaceBaseUrl(current: string): boolean {
  const trimmed = current.trim().replace(/\/$/, '');
  if (!trimmed) return true;
  const defaults = Object.values(PROTOCOL_DEFAULT_BASE_URL).map((u) => u.replace(/\/$/, ''));
  return defaults.includes(trimmed);
}

/** 仅在空白或仍是内置默认值时替换 Base；用户自定义地址不改动。 */
export function applyProtocolChange(currentBaseUrl: string, nextProtocol: AiModelProtocol): string {
  if (shouldReplaceBaseUrl(currentBaseUrl)) {
    return suggestedBaseUrlForProtocol(nextProtocol);
  }
  return currentBaseUrl;
}
