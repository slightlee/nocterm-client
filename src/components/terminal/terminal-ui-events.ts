import type { TerminalAppendOutputEvent } from './terminal-types';

export const TERMINAL_APPEND_OUTPUT_EVENT = 'nocterm:terminal-append-output';

export function appendTerminalOutput(event: TerminalAppendOutputEvent): void {
  window.dispatchEvent(
    new CustomEvent<TerminalAppendOutputEvent>(TERMINAL_APPEND_OUTPUT_EVENT, {
      detail: event,
    })
  );
}
