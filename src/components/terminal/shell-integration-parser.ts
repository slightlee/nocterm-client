/* eslint-disable no-control-regex */
const ANSI_PATTERN =
  /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\)|[PX^_].*?\x1b\\|[@-Z\\-_])/g;
const CONTROL_PATTERN = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
/* eslint-enable no-control-regex */

export interface ParsedTerminalOutput {
  output: string;
  truncated: boolean;
}

export type TerminalProtocolEvent =
  | { type: 'command_start' }
  | { type: 'command_end'; exitCode: number | null };

export interface ParsedTerminalProtocolOutput {
  visibleOutput: string;
  events: TerminalProtocolEvent[];
}

export interface ParseTerminalOutputOptions {
  command: string;
  maxOutputLength: number;
}

function parseExitCode(value: string | undefined): number | null {
  if (!value || !/^-?\d+$/.test(value)) return null;
  return Number(value);
}

export function parseTerminalProtocolOutput(rawOutput: string): ParsedTerminalProtocolOutput {
  const events: TerminalProtocolEvent[] = [];
  /* eslint-disable no-control-regex */
  const visibleOutput = rawOutput.replace(
    /\x1b\]777;NOCTERM;(START|END)(?:;([0-9-]+))?\x07/g,
    (_match, eventType: string, exitCode: string | undefined) => {
      if (eventType === 'START') {
        events.push({ type: 'command_start' });
      } else {
        events.push({ type: 'command_end', exitCode: parseExitCode(exitCode) });
      }
      return '';
    }
  );
  /* eslint-enable no-control-regex */

  return { visibleOutput, events };
}

export function stripTerminalControlSequences(value: string): string {
  return value.replace(ANSI_PATTERN, '').replace(CONTROL_PATTERN, '');
}

function removeCommandEcho(output: string, command: string): string {
  const normalizedCommand = command.trim();
  if (!normalizedCommand) return output;

  const lines = output.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const echoIndex = lines.findIndex((line) => line.trim() === normalizedCommand);
  if (echoIndex < 0) return output;

  lines.splice(echoIndex, 1);
  return lines.join('\n');
}

export function parseTerminalExecutionOutput(
  rawOutput: string,
  options: ParseTerminalOutputOptions
): ParsedTerminalOutput {
  const cleaned = removeCommandEcho(
    stripTerminalControlSequences(rawOutput),
    options.command
  ).trim();
  const truncated = cleaned.length > options.maxOutputLength;

  return {
    output: truncated ? cleaned.slice(0, options.maxOutputLength) : cleaned,
    truncated,
  };
}
