import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTerminalSessionRuntime } from './terminal-session-runtime';
import type { TerminalHandle } from './Terminal';

vi.mock('./terminal-output-buffer', () => ({
  clearOutputBuffer: vi.fn(),
  readOutputBuffer: vi.fn(() => ''),
}));

describe('TerminalSessionRuntime', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('tracks open tokens and rejects concurrent opens', () => {
    const runtime = createTerminalSessionRuntime();
    const first = runtime.beginOpen('c1');
    const second = runtime.beginOpen('c1');

    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(runtime.hasPendingOpen('c1')).toBe(true);
    expect(runtime.isOpenCurrent('c1', first!)).toBe(true);

    runtime.clearPendingOpen('c1', first!);
    expect(runtime.hasPendingOpen('c1')).toBe(false);
  });

  it('writes through the bound handle', () => {
    const runtime = createTerminalSessionRuntime();
    const write = vi.fn();
    const handle: TerminalHandle = { write };

    runtime.setHandle('c1', handle);
    runtime.write('c1', 'hello');
    expect(write).toHaveBeenCalledWith('hello');

    runtime.setHandle('c1', null);
    runtime.write('c1', 'ignored');
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('prepareReconnect clears pending without dropping the handle', () => {
    const runtime = createTerminalSessionRuntime();
    const write = vi.fn();
    runtime.setHandle('c1', { write });
    runtime.beginOpen('c1');

    runtime.prepareReconnect('c1');
    expect(runtime.hasPendingOpen('c1')).toBe(false);
    runtime.write('c1', 'still-there');
    expect(write).toHaveBeenCalledWith('still-there');
  });
});
