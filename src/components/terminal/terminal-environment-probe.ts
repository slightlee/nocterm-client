import { executeInTerminal } from './terminal-execution-bridge';
import type { TerminalEnvironmentPatch } from './terminal-environment';
import { beginSilentTerminalOutput } from './terminal-output-visibility';
import type { TerminalSession } from './terminal-types';

type RemoteProbeShell = 'posix' | 'powershell';

interface RemoteEnvironmentProbeRequest {
  connectionId: string;
  terminalId: string;
  executionTarget: NonNullable<TerminalSession['executionTarget']>;
  shell?: RemoteProbeShell;
}

const START_MARKER = '__NOCTERM_ENV_START__';
const END_MARKER = '__NOCTERM_ENV_END__';

const POSIX_REMOTE_ENV_PROBE_COMMAND = [
  `printf '${START_MARKER}\\n'`,
  `printf 'platform=%s\\n' "$(uname -s 2>/dev/null || printf unknown)"`,
  `printf 'arch=%s\\n' "$(uname -m 2>/dev/null || printf unknown)"`,
  `printf 'shell=%s\\n' "$(basename "\${SHELL:-sh}")"`,
  `printf 'user=%s\\n' "$(whoami 2>/dev/null || printf unknown)"`,
  `printf 'cwd=%s\\n' "$(pwd -P 2>/dev/null || pwd)"`,
  `printf 'osVersion=%s\\n' "$(uname -sr 2>/dev/null || printf unknown)"`,
  `if [ -r /etc/os-release ]; then awk -F= '/^PRETTY_NAME=/{gsub(/^"|"$/, "", $2); print "distro="$2; found=1; exit} /^NAME=/{name=$2} END{if(!found && name){gsub(/^"|"$/, "", name); print "distro=" name}}' /etc/os-release; else printf 'distro=unknown\\n'; fi`,
  `printf '${END_MARKER}\\n'`,
].join('; ');

const POWERSHELL_REMOTE_ENV_PROBE_COMMAND = [
  `Write-Output '${START_MARKER}'`,
  `Write-Output 'platform=windows'`,
  `Write-Output "arch=$env:PROCESSOR_ARCHITECTURE"`,
  `Write-Output 'shell=powershell'`,
  `Write-Output "user=$env:USERNAME"`,
  `Write-Output "cwd=$((Get-Location).Path)"`,
  `Write-Output "osVersion=$([System.Environment]::OSVersion.VersionString)"`,
  `Write-Output '${END_MARKER}'`,
].join('; ');

function buildRemoteEnvironmentProbeCommand(shell: RemoteProbeShell): string {
  return shell === 'powershell'
    ? POWERSHELL_REMOTE_ENV_PROBE_COMMAND
    : POSIX_REMOTE_ENV_PROBE_COMMAND;
}

function normalizeProbeValue(value: string | undefined): string | undefined {
  const text = value?.trim();
  if (!text || text.toLowerCase() === 'unknown') return undefined;
  return text;
}

function parseRemoteEnvironmentProbe(output: string): TerminalEnvironmentPatch {
  const fields = new Map<string, string>();
  let inProbeBlock = false;

  for (const rawLine of output.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (line === START_MARKER) {
      inProbeBlock = true;
      continue;
    }
    if (line === END_MARKER) {
      break;
    }
    if (!inProbeBlock) continue;

    const separatorIndex = line.indexOf('=');
    if (separatorIndex <= 0) continue;
    fields.set(line.slice(0, separatorIndex), line.slice(separatorIndex + 1));
  }

  return {
    target: 'remote_terminal',
    platform: normalizeProbeValue(fields.get('platform')),
    shell: normalizeProbeValue(fields.get('shell')),
    arch: normalizeProbeValue(fields.get('arch')),
    user: normalizeProbeValue(fields.get('user')),
    cwd: normalizeProbeValue(fields.get('cwd')),
    osVersion: normalizeProbeValue(fields.get('osVersion')),
    distro: normalizeProbeValue(fields.get('distro')),
  };
}

export async function probeRemoteTerminalEnvironment(
  request: RemoteEnvironmentProbeRequest
): Promise<TerminalEnvironmentPatch> {
  const endSilentOutput = beginSilentTerminalOutput(request.connectionId, request.terminalId);
  try {
    const result = await executeInTerminal({
      toolCallId: `terminal-env-probe:${request.connectionId}:${request.terminalId}`,
      connectionId: request.connectionId,
      terminalId: request.terminalId,
      executionTarget: request.executionTarget,
      command: buildRemoteEnvironmentProbeCommand(request.shell ?? 'posix'),
      idleTimeoutMs: 800,
      executionTimeoutMs: 8_000,
      maxOutputLength: 8_000,
    });

    const environment = parseRemoteEnvironmentProbe(result.output);
    if (!environment.platform && !environment.shell) {
      return {
        target: 'remote_terminal',
        integrationStatus: 'degraded',
        degradationReason: result.error ?? '远程环境探测未返回可识别结果',
      };
    }
    return environment;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      target: 'remote_terminal',
      integrationStatus: 'degraded',
      degradationReason: `远程环境探测失败: ${message}`,
    };
  } finally {
    endSilentOutput();
  }
}
