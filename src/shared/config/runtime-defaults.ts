/** 前端运行时默认值集中入口。环境变量和用户配置应优先于这些兜底值。 */
export const DEFAULT_API_BASE_URL = 'http://localhost:8091';

/**
 * 平台模型兜底 model_key（极端情况下目录拉取失败时使用）。
 * 正常路径以 GET /api/v1/ai/models 返回的 isDefault 为准。
 */
export const DEFAULT_AI_MODEL = 'nocterm-default';

/** 本地偏好：当前选中的平台模型 model_key */
export const AI_SELECTED_MODEL_STORAGE_KEY = 'nocterm.ai.selectedModelKey';

export const DEFAULT_TERMINAL_SIZE = {
  cols: 80,
  rows: 24,
} as const;

export const DEFAULT_PANEL_WIDTHS = {
  sidebar: 300,
  aiPanel: 360,
} as const;

export const DEFAULT_TERMINAL_EXECUTION = {
  idleTimeoutMs: 1_200,
  executionTimeoutMs: 30_000,
  maxOutputLength: 64_000,
} as const;

export const DEFAULT_MONITOR_SETTINGS = {
  refreshSeconds: 60,
  failureRetrySeconds: 30,
  collectConcurrency: 1,
  initialCollectDelayMs: 1500,
  collectStaggerMs: 1500,
  metricsCacheMaxAgeMs: 10 * 60 * 1000,
} as const;

/** SSH config 导入只提供安全兜底，不在缺少 User 时静默假设 root。 */
export const DEFAULT_SSH_CONFIG_IMPORT = {
  groupName: 'SSH Config',
  port: 22,
} as const;
