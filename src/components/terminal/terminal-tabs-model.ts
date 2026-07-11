import type { TerminalSession } from './terminal-types';

export const CWD_PARSE_DELAY_MS = 150;
export const CWD_PARSE_BUFFER_LIMIT = 8192;
export const REMOTE_ENV_PROBE_DELAY_MS = 800;
export const PRIMARY_LOCAL_CONNECTION_ID = 'local:default';
export const EXTRA_LOCAL_CONNECTION_ID_PREFIX = 'local:extra:';

export function isTauriSshSession(session: TerminalSession | undefined): boolean {
  return session?.kind === 'remote';
}

/* eslint-disable no-control-regex */
/** 从终端输出中解析当前工作目录。 */
export function extractCwd(data: string): string | null {
  const osc7Matches = [...data.matchAll(/\x1b]7;file:\/\/[^/]*(\/[^\x07\x1b]*)/g)];
  const lastOsc7 = osc7Matches[osc7Matches.length - 1];
  if (lastOsc7?.[1]) {
    try {
      return decodeURIComponent(lastOsc7[1]);
    } catch {
      return lastOsc7[1];
    }
  }

  // 先清除 ANSI 转义序列（OSC、CSI 等），避免干扰正则。
  const clean = data
    .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '')
    .replace(/\x1b\][^\x07\x1b]*/g, '')
    .replace(/\x1b\][^\x1b]*\x1b\\/g, '');

  const lines = clean.split('\n');
  let lastPath: string | null = null;
  for (const line of lines) {
    const remotePrompt = line.match(/[\w.-]+@[\w.-]+:([^\r\n$#]+)[$#]/);
    if (remotePrompt) {
      const path = remotePrompt[1].trim();
      lastPath = path || '~';
      continue;
    }

    // 兼容常见本地 zsh/oh-my-zsh 提示符，例如：➜  project git:(main)。
    const zshPrompt = line.match(/(?:^|\r)\s*(?:➜|❯|❱|>)\s+([~./][^\r\n$#%]*)/);
    if (zshPrompt) {
      const path = zshPrompt[1].replace(/\s+git:\(.+$/, '').trim();
      lastPath = path || '~';
    }
  }
  return lastPath;
}
/* eslint-enable no-control-regex */

export interface SshDisconnectMessage {
  title: string;
  detail?: string;
  canReconnect: boolean;
}

export function resolveSshDisconnectMessage(
  output: string,
  status: 'closed' | 'error'
): SshDisconnectMessage {
  const text = output.toLowerCase();

  if (text.includes('permission denied (publickey)')) {
    return {
      title: '认证失败',
      detail: 'Permission denied (publickey)',
      canReconnect: false,
    };
  }
  if (text.includes('permission denied')) {
    return {
      title: '认证失败',
      detail: '请查看终端输出。',
      canReconnect: false,
    };
  }
  if (text.includes('no route to host') || text.includes('network is unreachable')) {
    return {
      title: '网络不可达',
      detail: '请检查网络、VPN 和安全组。',
      canReconnect: false,
    };
  }
  if (text.includes('connection timed out') || text.includes('operation timed out')) {
    return {
      title: '连接超时',
      detail: '请检查地址、端口和防火墙。',
      canReconnect: true,
    };
  }
  if (text.includes('connection refused')) {
    return {
      title: '服务器拒绝连接',
      detail: '请确认 SSH 服务和端口配置。',
      canReconnect: false,
    };
  }
  if (text.includes('host key verification failed')) {
    return {
      title: '主机密钥校验失败',
      detail: '请检查 known_hosts 主机指纹。',
      canReconnect: false,
    };
  }
  if (text.includes('private key') || text.includes('identity file')) {
    return {
      title: '密钥不可用',
      detail: '请检查私钥路径、权限和格式。',
      canReconnect: false,
    };
  }

  return {
    title: status === 'error' ? '连接失败' : '连接已断开',
    detail: status === 'error' ? '请查看终端输出后重试。' : '按 Enter 重新连接。',
    canReconnect: status === 'closed',
  };
}

export function formatSshDisconnectMessage(message: SshDisconnectMessage): string {
  const lines = [`\r\n\x1b[33m[SSH] ${message.title}\x1b[0m`];
  if (message.detail) {
    lines.push(`\r\n\x1b[90m[SSH] ${message.detail}\x1b[0m`);
  }
  return `${lines.join('')}\r\n`;
}
