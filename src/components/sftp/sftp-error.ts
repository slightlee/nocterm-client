const SFTP_ERROR_PREFIX = '__NOCTERM_SFTP_ERROR__';

type SftpErrorCode =
  | 'passwordUnsupported'
  | 'authFailed'
  | 'hostKeyFailed'
  | 'timeout'
  | 'connectionRefused'
  | 'hostUnreachable'
  | 'hostResolveFailed'
  | 'pathMissing'
  | 'permissionDenied'
  | 'invalidPath'
  | 'localCredentialMissing'
  | 'unknown';

interface ParsedSftpError {
  code: SftpErrorCode;
  message: string;
  detail: string;
}

const SFTP_ERROR_MESSAGES: Record<SftpErrorCode, string> = {
  passwordUnsupported:
    '认证失败：缺少可用于非交互 SSH 的本机密码凭据，请编辑连接重新保存密码、绑定私钥或使用 SSH Agent。',
  authFailed: '认证失败：服务器拒绝登录，请检查用户名、密码、私钥或 SSH Agent 配置。',
  hostKeyFailed: '主机校验失败：服务器指纹校验未通过，请确认该主机可信后重新连接。',
  timeout: '连接超时：请检查服务器地址、端口或网络连通性。',
  connectionRefused: '连接被拒绝：请检查 SSH 服务是否启动，以及端口是否正确。',
  hostUnreachable: '无法连接服务器：请检查网络、防火墙或服务器状态。',
  hostResolveFailed: '主机解析失败：请检查服务器地址是否正确。',
  pathMissing: '路径不存在：请检查远程目录是否已被删除或路径是否正确。',
  permissionDenied: '权限不足：当前账号没有执行该远程文件操作的权限。',
  invalidPath: '远程路径无效：请检查路径内容后重试。',
  localCredentialMissing: '本机凭据缺失：请编辑连接重新保存密码、重新绑定私钥或切换为 SSH Agent。',
  unknown: '远程文件操作失败，请检查连接配置或稍后重试。',
};

function getErrorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function parseSftpError(message: string): ParsedSftpError | null {
  if (!message.startsWith(SFTP_ERROR_PREFIX)) return null;
  const [, code = 'unknown', encodedDetail = ''] = message.split('\t');
  const normalizedCode = code in SFTP_ERROR_MESSAGES ? (code as SftpErrorCode) : 'unknown';
  const detail = encodedDetail ? decodeURIComponent(encodedDetail) : '';
  return {
    code: normalizedCode,
    message: SFTP_ERROR_MESSAGES[normalizedCode],
    detail,
  };
}

function normalizeLegacySftpError(message: string): string {
  if (
    message.includes('AI 命令执行不能使用交互式密码认证') ||
    message.includes('SFTP 文件浏览暂不支持交互式密码认证')
  ) {
    return SFTP_ERROR_MESSAGES.passwordUnsupported;
  }

  if (message.includes('Permission denied')) return SFTP_ERROR_MESSAGES.authFailed;
  if (message.includes('Host key verification failed')) return SFTP_ERROR_MESSAGES.hostKeyFailed;
  if (message.includes('Connection timed out') || message.includes('Operation timed out')) {
    return SFTP_ERROR_MESSAGES.timeout;
  }
  if (message.includes('Connection refused')) return SFTP_ERROR_MESSAGES.connectionRefused;
  if (message.includes('No route to host')) return SFTP_ERROR_MESSAGES.hostUnreachable;
  if (message.includes('Could not resolve hostname')) return SFTP_ERROR_MESSAGES.hostResolveFailed;
  if (message.includes('No such file or directory')) return SFTP_ERROR_MESSAGES.pathMissing;

  return message;
}

export function getSftpErrorMessage(err: unknown): string {
  const message = getErrorText(err).trim();
  if (!message) return SFTP_ERROR_MESSAGES.unknown;

  const parsed = parseSftpError(message);
  if (parsed) return parsed.message;

  return normalizeLegacySftpError(message);
}

export function getSftpErrorDetail(err: unknown): string {
  const message = getErrorText(err).trim();
  const parsed = parseSftpError(message);
  return parsed?.detail || message;
}
