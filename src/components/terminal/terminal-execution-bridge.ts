import { DEFAULT_TERMINAL_EXECUTION } from '../../shared/config/runtime-defaults';
import { writeLocalTerminal } from './local-terminal-api';
import { writeTauriSshTerminal } from './tauri-ssh-terminal-api';
import {
  parseTerminalExecutionOutput,
  parseTerminalProtocolOutput,
} from './shell-integration-parser';
import { TERMINAL_EXIT_EVENT, TERMINAL_OUTPUT_EVENT } from './terminal-ui-events';
import type { TerminalExitEvent, TerminalOutputEvent, TerminalSession } from './terminal-types';

const TERMINAL_INTERRUPT_SIGNAL = '\x03';
const TERMINAL_EXECUTION_PROTOCOL_VERSION = 'terminal-execution/v1';
const terminalExecutionQueues = new Map<string, Promise<void>>();

export interface TerminalExecutionRequest {
  toolCallId: string;
  connectionId: string;
  terminalId: string;
  executionTarget: NonNullable<TerminalSession['executionTarget']>;
  command: string;
  signal?: AbortSignal;
  idleTimeoutMs?: number;
  executionTimeoutMs?: number;
  maxOutputLength?: number;
}

export interface TerminalExecutionResult {
  toolCallId: string;
  status: 'success' | 'timeout' | 'cancelled' | 'error';
  output: string;
  exitCode: number | null;
  durationMs: number;
  truncated: boolean;
  redacted: boolean;
  timedOut: boolean;
  degraded: boolean;
  protocolVersion: string;
  error?: string;
}

function createAbortError(): Error {
  const error = new Error('终端执行已取消');
  error.name = 'AbortError';
  return error;
}

function resolveWriter(executionTarget: TerminalExecutionRequest['executionTarget']) {
  return executionTarget === 'local_terminal' ? writeLocalTerminal : writeTauriSshTerminal;
}

function appendCommandTerminator(command: string): string {
  return command.endsWith('\r') || command.endsWith('\n') ? command : `${command}\r`;
}

function getExecutionQueueKey(request: TerminalExecutionRequest): string {
  return `${request.connectionId}:${request.terminalId}`;
}

async function runTerminalExecution(
  request: TerminalExecutionRequest
): Promise<TerminalExecutionResult> {
  if (request.signal?.aborted) {
    throw createAbortError();
  }

  const idleTimeoutMs = request.idleTimeoutMs ?? DEFAULT_TERMINAL_EXECUTION.idleTimeoutMs;
  const executionTimeoutMs =
    request.executionTimeoutMs ?? DEFAULT_TERMINAL_EXECUTION.executionTimeoutMs;
  const maxOutputLength = request.maxOutputLength ?? DEFAULT_TERMINAL_EXECUTION.maxOutputLength;
  const startedAt = performance.now();
  const chunks: string[] = [];

  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let executionTimer: ReturnType<typeof setTimeout> | null = null;
  let settled = false;
  let commandStarted = false;
  let commandSubmitted = false;

  return new Promise<TerminalExecutionResult>((resolve, reject) => {
    const writer = resolveWriter(request.executionTarget);

    const cleanup = () => {
      window.removeEventListener(TERMINAL_OUTPUT_EVENT, handleOutput);
      window.removeEventListener(TERMINAL_EXIT_EVENT, handleTerminalExit);
      request.signal?.removeEventListener('abort', handleAbort);
      if (idleTimer) clearTimeout(idleTimer);
      if (executionTimer) clearTimeout(executionTimer);
    };

    const interruptSubmittedCommand = () => {
      if (!commandSubmitted && !commandStarted) return;
      void writer(request.terminalId, TERMINAL_INTERRUPT_SIGNAL).catch(() => {});
    };

    const finish = (
      status: TerminalExecutionResult['status'],
      exitCode: number | null,
      degraded: boolean,
      error?: string
    ) => {
      if (settled) return;
      settled = true;
      cleanup();

      const parsed = parseTerminalExecutionOutput(chunks.join(''), {
        command: request.command,
        maxOutputLength,
      });
      resolve({
        toolCallId: request.toolCallId,
        status,
        output: parsed.output,
        exitCode,
        durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
        truncated: parsed.truncated,
        redacted: false,
        timedOut: status === 'timeout',
        degraded,
        protocolVersion: TERMINAL_EXECUTION_PROTOCOL_VERSION,
        error,
      });
    };

    function handleAbort() {
      if (settled) return;
      settled = true;
      cleanup();
      interruptSubmittedCommand();
      reject(createAbortError());
    }

    function scheduleIdleFinish() {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => finish('success', null, true), idleTimeoutMs);
    }

    function handleOutput(event: Event) {
      const detail = (event as CustomEvent<TerminalOutputEvent>).detail;
      if (!detail || detail.connectionId !== request.connectionId) return;
      if (detail.terminalId && detail.terminalId !== request.terminalId) return;

      const parsed = parseTerminalProtocolOutput(detail.data);
      for (const protocolEvent of parsed.events) {
        if (protocolEvent.type === 'command_start') {
          commandStarted = true;
          chunks.length = 0;
          if (idleTimer) {
            clearTimeout(idleTimer);
            idleTimer = null;
          }
        } else if (commandStarted) {
          finish('success', protocolEvent.exitCode, false);
          return;
        }
      }

      if (parsed.visibleOutput) {
        chunks.push(parsed.visibleOutput);
        scheduleIdleFinish();
      }
    }

    function handleTerminalExit(event: Event) {
      const detail = (event as CustomEvent<TerminalExitEvent>).detail;
      if (!detail || detail.connectionId !== request.connectionId) return;
      if (detail.terminalId && detail.terminalId !== request.terminalId) return;
      finish('error', detail.code ?? null, true, '终端连接已断开');
    }

    window.addEventListener(TERMINAL_OUTPUT_EVENT, handleOutput);
    window.addEventListener(TERMINAL_EXIT_EVENT, handleTerminalExit);
    request.signal?.addEventListener('abort', handleAbort, { once: true });
    executionTimer = setTimeout(
      () => finish('timeout', null, true, '终端执行结果采集超时'),
      executionTimeoutMs
    );

    writer(request.terminalId, appendCommandTerminator(request.command))
      .then(() => {
        commandSubmitted = true;
        if (!settled && !commandStarted) {
          scheduleIdleFinish();
        }
      })
      .catch((err: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        const message = err instanceof Error ? err.message : String(err);
        resolve({
          toolCallId: request.toolCallId,
          status: 'error',
          output: '',
          exitCode: null,
          durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
          truncated: false,
          redacted: false,
          timedOut: false,
          degraded: true,
          protocolVersion: TERMINAL_EXECUTION_PROTOCOL_VERSION,
          error: message,
        });
      });
  });
}

export async function executeInTerminal(
  request: TerminalExecutionRequest
): Promise<TerminalExecutionResult> {
  const queueKey = getExecutionQueueKey(request);
  const previous = terminalExecutionQueues.get(queueKey) ?? Promise.resolve();
  let releaseQueue: () => void = () => {};
  const current = new Promise<void>((resolve) => {
    releaseQueue = resolve;
  });
  const next = previous.catch(() => {}).then(() => current);
  terminalExecutionQueues.set(queueKey, next);

  await previous.catch(() => {});
  try {
    return await runTerminalExecution(request);
  } finally {
    releaseQueue();
    if (terminalExecutionQueues.get(queueKey) === next) {
      terminalExecutionQueues.delete(queueKey);
    }
  }
}
