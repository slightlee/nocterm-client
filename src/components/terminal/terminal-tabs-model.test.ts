import { describe, expect, it } from 'vitest';
import {
  extractCwd,
  formatSshDisconnectMessage,
  resolveSshDisconnectMessage,
} from './terminal-tabs-model';
import {
  canEnterToReconnect,
  canResizeTransport,
  canWriteToTransport,
  shouldAutoOpenSession,
} from './terminal-session-state';

describe('extractCwd', () => {
  it('parses OSC 7 file URL paths', () => {
    const data = '\x1b]7;file://hostname/Users/ming/project\x07';
    expect(extractCwd(data)).toBe('/Users/ming/project');
  });

  it('parses remote bash/zsh style prompts', () => {
    const data = 'user@host:/var/log$ ';
    expect(extractCwd(data)).toBe('/var/log');
  });

  it('parses oh-my-zsh style prompts', () => {
    const data = '➜  ~/code git:(main) ';
    expect(extractCwd(data)).toBe('~/code');
  });

  it('returns null when no path can be inferred', () => {
    expect(extractCwd('hello world\r\n')).toBeNull();
  });
});

describe('resolveSshDisconnectMessage', () => {
  it('detects publickey auth failures as non-reconnectable', () => {
    const message = resolveSshDisconnectMessage('Permission denied (publickey).', 'closed');
    expect(message.title).toBe('认证失败');
    expect(message.canReconnect).toBe(false);
  });

  it('detects timeouts as reconnectable', () => {
    const message = resolveSshDisconnectMessage('Connection timed out', 'closed');
    expect(message.title).toBe('连接超时');
    expect(message.canReconnect).toBe(true);
  });

  it('defaults closed connections to reconnectable', () => {
    const message = resolveSshDisconnectMessage('', 'closed');
    expect(message.title).toBe('连接已断开');
    expect(message.canReconnect).toBe(true);
  });

  it('formats visible terminal text', () => {
    const text = formatSshDisconnectMessage({
      title: '连接超时',
      detail: '请检查地址、端口和防火墙。',
      canReconnect: true,
    });
    expect(text).toContain('[SSH] 连接超时');
    expect(text).toContain('请检查地址、端口和防火墙。');
  });
});

describe('terminal session state machine helpers', () => {
  it('only allows write/resize on connecting or open', () => {
    expect(canWriteToTransport('connecting')).toBe(true);
    expect(canWriteToTransport('open')).toBe(true);
    expect(canWriteToTransport('closed')).toBe(false);
    expect(canWriteToTransport('error')).toBe(false);
    expect(canResizeTransport('open')).toBe(true);
    expect(canResizeTransport('error')).toBe(false);
  });

  it('auto-opens only when no terminalId and not pending', () => {
    expect(shouldAutoOpenSession({ terminalId: null }, false)).toBe(true);
    expect(shouldAutoOpenSession({ terminalId: null }, true)).toBe(false);
    expect(shouldAutoOpenSession({ terminalId: 'local-1' }, false)).toBe(false);
  });

  it('allows enter-to-reconnect only when closed and policy permits', () => {
    expect(canEnterToReconnect('closed', true)).toBe(true);
    expect(canEnterToReconnect('closed', false)).toBe(false);
    expect(canEnterToReconnect('error', true)).toBe(false);
  });
});
