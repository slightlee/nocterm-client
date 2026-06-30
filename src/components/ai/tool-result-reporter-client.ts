import { postToolAction, postToolResult } from './ai-api';
import type { ToolActionRequest, ToolResultRequest } from './ai-types';

/** 工具审批动作与客户端执行结果上报客户端。 */
export interface ToolResultReporterClient {
  postAction(request: ToolActionRequest): Promise<void>;
  postResult(request: ToolResultRequest): Promise<void>;
}

const toolResultReporterClient: ToolResultReporterClient = {
  postAction: postToolAction,
  postResult: postToolResult,
};

export function resolveToolResultReporterClient(): ToolResultReporterClient {
  return toolResultReporterClient;
}
