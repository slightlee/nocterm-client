import type {
  TerminalAppendOutputEvent,
  TerminalExitEvent,
  TerminalOutputEvent,
} from './terminal-types';

export const TERMINAL_APPEND_OUTPUT_EVENT = 'nocterm:terminal-append-output';
export const TERMINAL_OUTPUT_EVENT = 'nocterm:terminal-output';
export const TERMINAL_EXIT_EVENT = 'nocterm:terminal-exit';

export function appendTerminalOutput(event: TerminalAppendOutputEvent): void {
  window.dispatchEvent(
    new CustomEvent<TerminalAppendOutputEvent>(TERMINAL_APPEND_OUTPUT_EVENT, {
      detail: event,
    })
  );
}

export function emitTerminalOutput(event: TerminalOutputEvent): void {
  window.dispatchEvent(
    new CustomEvent<TerminalOutputEvent>(TERMINAL_OUTPUT_EVENT, {
      detail: event,
    })
  );
}

export function emitTerminalExit(event: TerminalExitEvent): void {
  window.dispatchEvent(
    new CustomEvent<TerminalExitEvent>(TERMINAL_EXIT_EVENT, {
      detail: event,
    })
  );
}
