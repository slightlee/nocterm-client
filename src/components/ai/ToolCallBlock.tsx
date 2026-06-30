import { useState } from 'react';
import clsx from 'clsx';
import type { ToolCall, ToolConfirmAction } from './ai-types';
import styles from './ToolCallBlock.module.css';

interface ToolCallBlockProps {
  toolCall: ToolCall;
  onAction: (toolCallId: string, action: ToolConfirmAction) => void;
}

/** 工具状态 → CSS class 映射 */
const STATUS_CLASS: Record<ToolCall['status'], string> = {
  pending: styles.statusPending,
  running: styles.statusRunning,
  success: styles.statusSuccess,
  error: styles.statusError,
  timeout: styles.statusError,
  cancelled: styles.statusRejected,
  rejected: styles.statusRejected,
  blocked: styles.statusBlocked,
  expired: styles.statusExpired,
};

/** 工具状态 → 显示文本 */
const STATUS_LABEL: Record<ToolCall['status'], string> = {
  pending: '待确认',
  running: '执行中',
  success: '完成',
  error: '失败',
  timeout: '超时',
  cancelled: '已取消',
  rejected: '已拒绝',
  blocked: '已拦截',
  expired: '已过期',
};

/** 风险等级标签 */
const RISK_LABEL: Record<string, string> = {
  low: '低风险',
  medium: '中风险',
  high: '高风险',
};

/** 结果折叠阈值 */
const COLLAPSE_THRESHOLD = 200;

function parseToolArguments(args: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(args) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function getToolTitle(name: string): string {
  if (name === 'execute_command') return '执行命令';
  return name;
}

function getCommand(args: string): string | null {
  const parsed = parseToolArguments(args);
  const command = parsed?.command;
  return typeof command === 'string' && command.trim() ? command : null;
}

function ToolCallBlock({ toolCall, onAction }: ToolCallBlockProps) {
  const [expanded, setExpanded] = useState(false);
  const {
    id,
    toolCallId,
    name,
    arguments: args,
    description,
    riskLevel,
    result,
    status,
  } = toolCall;

  const isPending = status === 'pending' && toolCall.requiresApproval;
  const isRunning = status === 'running';
  const isBlocked = status === 'blocked';
  const actionId = toolCallId ?? id;
  const hasResult = !!result;
  const isLongResult = hasResult && result!.length > COLLAPSE_THRESHOLD;
  const command = getCommand(args);
  const hasMeta =
    (!command && (toolCall.exitCode !== undefined || toolCall.durationMs !== undefined)) ||
    toolCall.truncated ||
    toolCall.redacted;
  const showRisk = riskLevel && riskLevel !== 'low';
  const showStatus = status !== 'success';
  const showExitCode = toolCall.exitCode !== undefined && status !== 'success';

  return (
    <div className={styles.block}>
      {/* 头部：工具名 + 状态 */}
      <div className={styles.header}>
        <span className={styles.name}>{getToolTitle(name)}</span>
        {showRisk && <span className={styles.risk}>{RISK_LABEL[riskLevel]}</span>}
        <span className={styles.summary}>
          {showExitCode && <span>exit {toolCall.exitCode ?? 'unknown'}</span>}
          {toolCall.durationMs !== undefined && <span>{toolCall.durationMs} ms</span>}
          {showStatus && (
            <span className={clsx(styles.status, STATUS_CLASS[status])}>
              {STATUS_LABEL[status]}
            </span>
          )}
        </span>
      </div>

      {/* 描述或参数 */}
      {command ? (
        <div className={styles.commandLine}>
          <span>命令</span>
          <code>{command}</code>
        </div>
      ) : (
        <>
          {description && <div className={styles.desc}>{description}</div>}
          {args && <pre className={styles.args}>{args}</pre>}
        </>
      )}

      {/* 确认按钮（pending + requiresApproval） */}
      {isPending && (
        <div className={styles.actions}>
          <button className={styles.allowBtn} onClick={() => onAction(actionId, 'approve')}>
            Allow
          </button>
          <button className={styles.rejectBtn} onClick={() => onAction(actionId, 'reject')}>
            Reject
          </button>
        </div>
      )}

      {isRunning && (
        <div className={styles.actions}>
          <button className={styles.rejectBtn} onClick={() => onAction(actionId, 'cancel')}>
            Cancel
          </button>
        </div>
      )}

      {/* 拦截说明 */}
      {isBlocked && <div className={styles.blockedMsg}>命令被安全策略拒绝</div>}

      {hasMeta && (
        <div className={styles.meta}>
          {toolCall.exitCode !== undefined && !command && (
            <span>exit {toolCall.exitCode ?? 'unknown'}</span>
          )}
          {toolCall.durationMs !== undefined && !command && <span>{toolCall.durationMs} ms</span>}
          {toolCall.truncated && <span>已截断</span>}
          {toolCall.redacted && <span>已脱敏</span>}
        </div>
      )}

      {/* 执行结果 */}
      {hasResult && !isBlocked && (
        <div className={styles.resultSection}>
          {isLongResult && !expanded ? (
            <button className={styles.expandBtn} onClick={() => setExpanded(true)}>
              ▶ 展开结果 ({result!.length} 字符)
            </button>
          ) : null}
          {(expanded || !isLongResult) && <pre className={styles.result}>{result}</pre>}
          {expanded && isLongResult && (
            <button className={styles.expandBtn} onClick={() => setExpanded(false)}>
              ▼ 收起
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default ToolCallBlock;
