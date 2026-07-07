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

const EXPECTED_MODE_LABEL: Record<string, string> = {
  oneshot: '一次性命令',
  interactive: '交互命令',
  long_running: '长运行命令',
  shell_state_mutation: '改变 shell 状态',
  unknown: '未知模式',
};

const APPROVAL_STRENGTH_LABEL: Record<string, string> = {
  auto: '自动执行',
  normal_confirm: '普通确认',
  strong_confirm: '强确认',
  type_command_confirm: '输入命令确认',
  blocked: '系统拦截',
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

function getExpectedMode(toolCall: ToolCall): string | undefined {
  if (toolCall.expectedMode) return toolCall.expectedMode;
  const parsed = parseToolArguments(toolCall.arguments);
  const expectedMode = parsed?.expectedMode;
  return typeof expectedMode === 'string' ? expectedMode : undefined;
}

function ToolCallBlock({ toolCall, onAction }: ToolCallBlockProps) {
  const [expanded, setExpanded] = useState(false);
  const [typedCommand, setTypedCommand] = useState('');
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
  const hasMeta = toolCall.truncated || toolCall.redacted || toolCall.degraded;
  const showRisk = riskLevel && riskLevel !== 'low';
  const showStatus = status !== 'success';
  const showExitCode = toolCall.exitCode !== undefined;
  const expectedMode = getExpectedMode(toolCall);
  const approvalStrength = toolCall.approvalStrength;
  const approveLabel = approvalStrength === 'strong_confirm' ? '确认执行高风险命令' : '确认执行';
  const requiresTypedConfirm = approvalStrength === 'type_command_confirm';
  const canApprove = !requiresTypedConfirm || (!!command && typedCommand.trim() === command.trim());

  return (
    <div className={styles.block}>
      {/* 头部：工具名 + 状态 */}
      <div className={styles.header}>
        <span className={styles.name}>{getToolTitle(name)}</span>
        {showRisk && <span className={styles.risk}>{RISK_LABEL[riskLevel]}</span>}
        {approvalStrength && (
          <span className={styles.approval}>
            {APPROVAL_STRENGTH_LABEL[approvalStrength] ?? approvalStrength}
          </span>
        )}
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
        args && <pre className={styles.args}>{args}</pre>
      )}

      <div className={styles.contextGrid}>
        {toolCall.executionTarget && (
          <span>
            目标：{toolCall.executionTarget === 'local_terminal' ? '本地终端' : '远程终端'}
          </span>
        )}
        {toolCall.targetConnectionName && <span>连接：{toolCall.targetConnectionName}</span>}
        {toolCall.targetHost && <span>Host：{toolCall.targetHost}</span>}
        {toolCall.targetCwd && <span>CWD：{toolCall.targetCwd}</span>}
        {expectedMode && <span>模式：{EXPECTED_MODE_LABEL[expectedMode] ?? expectedMode}</span>}
      </div>

      {(description || toolCall.policySummary) && (
        <div className={styles.policyBox}>
          {description && <div>{description}</div>}
          {toolCall.policySummary && <div>策略：{toolCall.policySummary}</div>}
        </div>
      )}

      {/* 确认按钮（pending + requiresApproval） */}
      {isPending && (
        <div className={styles.actions}>
          {requiresTypedConfirm && command && (
            <input
              className={styles.confirmInput}
              value={typedCommand}
              placeholder="输入完整命令以确认"
              onChange={(event) => setTypedCommand(event.target.value)}
            />
          )}
          <button
            className={styles.allowBtn}
            disabled={!canApprove}
            onClick={() => onAction(actionId, 'approve')}
          >
            {approveLabel}
          </button>
          <button className={styles.rejectBtn} onClick={() => onAction(actionId, 'reject')}>
            拒绝
          </button>
        </div>
      )}

      {isRunning && (
        <div className={styles.actions}>
          <button className={styles.rejectBtn} onClick={() => onAction(actionId, 'cancel')}>
            取消执行
          </button>
        </div>
      )}

      {/* 拦截说明 */}
      {isBlocked && <div className={styles.blockedMsg}>命令被安全策略拒绝</div>}

      {hasMeta && (
        <div className={styles.meta}>
          {toolCall.truncated && <span>已截断</span>}
          {toolCall.redacted && <span>已脱敏</span>}
          {toolCall.degraded && <span>降级采集</span>}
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
