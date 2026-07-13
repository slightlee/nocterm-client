import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../../shared/utils/tauri-runtime';

export type AiModelProtocol = 'openai_compatible' | 'anthropic';

export interface AiModelProfile {
  profileId: string;
  displayName: string;
  protocol: AiModelProtocol | string;
  baseUrl: string;
  modelId: string;
  supportsTools: number;
  secretRef?: string | null;
  sortOrder?: number | null;
  createdAt: string;
  updatedAt: string;
  lastTestedAt?: string | null;
  lastTestStatus?: string | null;
  hasApiKey?: boolean;
}

export async function listAiModelProfiles(): Promise<AiModelProfile[]> {
  if (!isTauriRuntime()) return [];
  return invoke<AiModelProfile[]>('list_ai_model_profiles');
}

export async function upsertAiModelProfile(
  profile: AiModelProfile,
  apiKey?: string
): Promise<AiModelProfile> {
  if (!isTauriRuntime()) {
    throw new Error('自定义模型仅在桌面客户端可用');
  }
  return invoke<AiModelProfile>('upsert_ai_model_profile', {
    profile,
    apiKey: apiKey?.trim() ? apiKey.trim() : null,
  });
}

export async function deleteAiModelProfile(profileId: string): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error('自定义模型仅在桌面客户端可用');
  }
  await invoke('delete_ai_model_profile', { profileId });
}

export async function getAiModelApiKey(profileId: string): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error('自定义模型仅在桌面客户端可用');
  }
  return invoke<string>('get_ai_model_api_key', { profileId });
}

export function createEmptyAiModelProfile(): AiModelProfile {
  const id =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `custom-${Date.now()}`;
  const now = String(Math.floor(Date.now() / 1000));
  return {
    profileId: id,
    displayName: '',
    protocol: 'openai_compatible',
    baseUrl: 'https://api.openai.com/v1',
    modelId: '',
    supportsTools: 1,
    sortOrder: Date.now(),
    createdAt: now,
    updatedAt: now,
    hasApiKey: false,
  };
}
