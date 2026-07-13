import { del, get, post, postEventStream } from '../../shared/api/http-client';
import type {
  AiSession,
  AiSessionDetail,
  AiStreamChunk,
  ChatRequest,
  PlatformAiModel,
  ToolActionRequest,
  ToolResultRequest,
} from './ai-types';

/** 获取平台模型目录 */
export function getPlatformModels(): Promise<PlatformAiModel[]> {
  return get<PlatformAiModel[]>('/api/v1/ai/models');
}

/** 测试自定义模型连通性（Key 走本地后端 Header，不进入请求体；modelId 可选） */
export function testCustomModel(params: {
  protocol: string;
  baseUrl: string;
  modelId?: string;
  apiKey: string;
}): Promise<{ ok: boolean; message: string }> {
  return post<{ ok: boolean; message: string }>(
    '/api/v1/ai/models/test',
    {
      protocol: params.protocol,
      baseUrl: params.baseUrl,
      modelId: params.modelId,
    },
    { 'X-Nocterm-Upstream-Api-Key': params.apiKey }
  );
}

export interface DiscoveredUpstreamModel {
  id: string;
  name?: string;
}

/** 从自定义上游拉取可用模型列表（Key 走本地后端 Header，不进入请求体） */
export function discoverCustomModels(params: {
  protocol: string;
  baseUrl: string;
  apiKey: string;
}): Promise<{
  ok: boolean;
  message: string;
  models: DiscoveredUpstreamModel[];
}> {
  return post(
    '/api/v1/ai/models/discover',
    {
      protocol: params.protocol,
      baseUrl: params.baseUrl,
    },
    { 'X-Nocterm-Upstream-Api-Key': params.apiKey }
  );
}

/** 发送消息，返回 SSE 流 */
export async function chatStream(
  request: ChatRequest,
  onChunk: (chunk: AiStreamChunk) => void,
  signal?: AbortSignal
): Promise<void> {
  const { upstreamApiKey, ...body } = request;
  const headers: Record<string, string> = {};
  if (upstreamApiKey) {
    headers['X-Nocterm-Upstream-Api-Key'] = upstreamApiKey;
  }
  return postEventStream(
    '/api/v1/ai/chat',
    body,
    (data) => {
      try {
        onChunk(JSON.parse(data) as AiStreamChunk);
      } catch {
        // 忽略无法解析的 SSE 数据行。
      }
    },
    signal,
    headers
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
