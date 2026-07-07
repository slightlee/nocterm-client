import type {
  TerminalEnvironment,
  TerminalEnvironmentName,
  TerminalExecutionTarget,
  TerminalIntegrationStatus,
  TerminalPlatform,
  TerminalSession,
  TerminalShell,
} from './terminal-types';

export type TerminalEnvironmentPatch = Partial<
  Omit<TerminalEnvironment, 'target' | 'environment' | 'capabilities' | 'platform' | 'shell'>
> & {
  target?: TerminalExecutionTarget;
  platform?: TerminalPlatform | string;
  shell?: TerminalShell | string;
  environment?: TerminalEnvironmentName;
  capabilities?: string[];
};

const FULL_LIFECYCLE_CAPABILITIES = [
  'visible_output',
  'command_lifecycle',
  'exit_code',
  'cwd_tracking',
  'cancellation',
];

const VISIBLE_OUTPUT_CAPABILITIES = ['visible_output', 'cwd_tracking'];

interface TerminalCapabilityProfile {
  integrationStatus: TerminalIntegrationStatus;
  capabilities: string[];
  degradationReason?: string;
}

const LOCAL_SHELL_CAPABILITY_MATRIX: Record<TerminalShell, TerminalCapabilityProfile> = {
  zsh: {
    integrationStatus: 'ready',
    capabilities: FULL_LIFECYCLE_CAPABILITIES,
  },
  bash: {
    integrationStatus: 'ready',
    capabilities: FULL_LIFECYCLE_CAPABILITIES,
  },
  fish: {
    integrationStatus: 'degraded',
    capabilities: VISIBLE_OUTPUT_CAPABILITIES,
    degradationReason: '本地 fish 暂未接入命令生命周期事件',
  },
  powershell: {
    integrationStatus: 'degraded',
    capabilities: VISIBLE_OUTPUT_CAPABILITIES,
    degradationReason: '本地 PowerShell 暂未接入命令生命周期事件',
  },
  cmd: {
    integrationStatus: 'degraded',
    capabilities: VISIBLE_OUTPUT_CAPABILITIES,
    degradationReason: '本地 cmd 暂未接入命令生命周期事件',
  },
  sh: {
    integrationStatus: 'degraded',
    capabilities: VISIBLE_OUTPUT_CAPABILITIES,
    degradationReason: '本地 sh 暂未接入命令生命周期事件',
  },
  unknown: {
    integrationStatus: 'degraded',
    capabilities: ['visible_output'],
    degradationReason: '无法识别本地 shell，命令结果只能降级采集',
  },
};

const REMOTE_SHELL_CAPABILITY_MATRIX: Record<TerminalShell, TerminalCapabilityProfile> = {
  zsh: {
    integrationStatus: 'degraded',
    capabilities: VISIBLE_OUTPUT_CAPABILITIES,
    degradationReason: '远程 zsh 暂未接入命令生命周期事件',
  },
  bash: {
    integrationStatus: 'degraded',
    capabilities: VISIBLE_OUTPUT_CAPABILITIES,
    degradationReason: '远程 bash 暂未接入命令生命周期事件',
  },
  sh: {
    integrationStatus: 'degraded',
    capabilities: VISIBLE_OUTPUT_CAPABILITIES,
    degradationReason: '远程 sh 暂未接入命令生命周期事件',
  },
  fish: {
    integrationStatus: 'degraded',
    capabilities: VISIBLE_OUTPUT_CAPABILITIES,
    degradationReason: '远程 fish 暂未接入命令生命周期事件',
  },
  powershell: {
    integrationStatus: 'degraded',
    capabilities: VISIBLE_OUTPUT_CAPABILITIES,
    degradationReason: '远程 PowerShell 暂未接入命令生命周期事件',
  },
  cmd: {
    integrationStatus: 'unavailable',
    capabilities: [],
    degradationReason: '远程 cmd 暂无可用 SSH 探测与执行集成',
  },
  unknown: {
    integrationStatus: 'degraded',
    capabilities: ['visible_output'],
    degradationReason: '远程环境探测未完成，命令结果只能降级采集',
  },
};

function inferEnvironmentName(session: Pick<TerminalSession, 'kind' | 'connectionName' | 'host'>) {
  if (session.kind === 'local') return 'dev';
  const text = `${session.connectionName} ${session.host}`.toLowerCase();
  if (/prod|production|生产/.test(text)) return 'production';
  if (/stag|staging|预发/.test(text)) return 'staging';
  if (/dev|test|测试|local/.test(text)) return 'dev';
  return 'unknown';
}

function normalizePlatform(value: string | undefined): TerminalPlatform {
  const text = value?.toLowerCase() ?? '';
  if (text === 'darwin' || text === 'macos' || text === 'mac' || text === 'mac os x') {
    return 'macos';
  }
  if (text === 'linux') return 'linux';
  if (text === 'windows' || text === 'win32' || text === 'mingw' || text === 'msys') {
    return 'windows';
  }
  return 'unknown';
}

function normalizeShell(value: string | undefined): TerminalShell {
  const text = value?.toLowerCase() ?? '';
  if (text === 'zsh') return 'zsh';
  if (text === 'bash') return 'bash';
  if (text === 'fish') return 'fish';
  if (text === 'pwsh' || text === 'powershell' || text === 'powershell.exe') return 'powershell';
  if (text === 'cmd' || text === 'cmd.exe') return 'cmd';
  if (text === 'sh') return 'sh';
  return 'unknown';
}

function resolveCapabilityProfile(
  target: TerminalExecutionTarget,
  shell: TerminalShell
): TerminalCapabilityProfile {
  return target === 'local_terminal'
    ? LOCAL_SHELL_CAPABILITY_MATRIX[shell]
    : REMOTE_SHELL_CAPABILITY_MATRIX[shell];
}

export function createTerminalEnvironment(
  session: Pick<TerminalSession, 'kind' | 'connectionName' | 'host' | 'cwd' | 'executionTarget'>,
  patch: TerminalEnvironmentPatch = {}
): TerminalEnvironment {
  const target =
    patch.target ??
    session.executionTarget ??
    (session.kind === 'local' ? 'local_terminal' : 'remote_terminal');
  const platform = normalizePlatform(patch.platform);
  const shell = normalizeShell(patch.shell);
  const profile = resolveCapabilityProfile(target, shell);
  const integrationStatus = patch.integrationStatus ?? profile.integrationStatus;

  return {
    target,
    platform,
    shell,
    cwd: patch.cwd ?? session.cwd,
    user: patch.user,
    arch: patch.arch,
    osVersion: patch.osVersion,
    distro: patch.distro,
    environment: patch.environment ?? inferEnvironmentName(session),
    isTty: patch.isTty ?? true,
    integrationStatus,
    degradationReason:
      patch.degradationReason ??
      (integrationStatus === 'ready' ? undefined : profile.degradationReason),
    capabilities: patch.capabilities ?? profile.capabilities,
  };
}

export function mergeTerminalEnvironment(
  session: TerminalSession,
  patch: TerminalEnvironmentPatch
): TerminalEnvironment {
  const shouldRecomputeCapabilities = patch.target !== undefined || patch.shell !== undefined;
  return createTerminalEnvironment(session, {
    ...session.environment,
    ...patch,
    integrationStatus:
      patch.integrationStatus ??
      (shouldRecomputeCapabilities ? undefined : session.environment?.integrationStatus),
    degradationReason:
      patch.degradationReason ??
      (shouldRecomputeCapabilities ? undefined : session.environment?.degradationReason),
    capabilities:
      patch.capabilities ??
      (shouldRecomputeCapabilities ? undefined : session.environment?.capabilities),
    cwd: patch.cwd ?? session.cwd,
  });
}

export function resolveTerminalEnvironment(session: TerminalSession): TerminalEnvironment {
  return session.environment ?? createTerminalEnvironment(session);
}
