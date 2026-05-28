export interface IpcResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface IpcOptions {
  showError?: boolean;
  timeout?: number;
}
