type WsStatus = 'connecting' | 'open' | 'closed' | 'error';

type StatusCallback = (status: WsStatus) => void;
type MessageCallback = (data: string) => void;

interface WsManagerOptions {
  url: string;
  onMessage: MessageCallback;
  onStatus?: StatusCallback;
  /** WebSocket 关闭时回调（无论主动/被动），用于判断是否需要创建新终端 */
  onClose?: () => void;
  /** 最大重连次数，默认 5 */
  maxRetries?: number;
  /** 初始重连延迟（ms），默认 1000，每次翻倍 */
  baseDelay?: number;
}

export class WsManager {
  private url: string;
  private onMessage: MessageCallback;
  private onStatus?: StatusCallback;
  private onClose?: () => void;
  private maxRetries: number;
  private baseDelay: number;

  private ws: WebSocket | null = null;
  private retryCount = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalClose = false;
  /** 标记是否已关闭，用于立即停止消息处理 */
  private closed = false;

  constructor(options: WsManagerOptions) {
    this.url = options.url;
    this.onMessage = options.onMessage;
    this.onStatus = options.onStatus;
    this.onClose = options.onClose;
    this.maxRetries = options.maxRetries ?? 5;
    this.baseDelay = options.baseDelay ?? 1000;
  }

  connect(): void {
    this.intentionalClose = false;
    this.closed = false;
    this.retryCount = 0;
    this.doConnect();
  }

  close(): void {
    this.intentionalClose = true;
    this.closed = true;
    this.clearRetry();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    // onClose 由 onclose 事件触发，不在这里重复调用
    this.notifyStatus('closed');
  }

  send(data: string): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(data);
    }
  }

  get isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  private doConnect(): void {
    this.clearRetry();
    this.notifyStatus('connecting');

    try {
      this.ws = new WebSocket(this.url);
    } catch {
      this.notifyStatus('error');
      this.scheduleRetry();
      return;
    }

    this.ws.onopen = () => {
      this.notifyStatus('open');
    };

    this.ws.onmessage = (e) => {
      if (this.closed) return;
      if (typeof e.data === 'string') {
        this.onMessage(e.data);
      }
    };

    this.ws.onclose = () => {
      this.onClose?.();
      if (!this.intentionalClose) {
        this.notifyStatus('error');
        this.scheduleRetry();
      }
    };

    this.ws.onerror = () => {
      // onclose 会紧跟触发，不需要额外处理
    };
  }

  private scheduleRetry(): void {
    if (this.retryCount >= this.maxRetries) {
      this.notifyStatus('closed');
      return;
    }

    const delay = this.baseDelay * Math.pow(2, this.retryCount);
    this.retryCount++;

    this.retryTimer = setTimeout(() => {
      this.doConnect();
    }, delay);
  }

  private clearRetry(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private notifyStatus(status: WsStatus): void {
    this.onStatus?.(status);
  }
}
