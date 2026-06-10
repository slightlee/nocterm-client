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
  rejected: styles.statusRejected,
  blocked: styles.statusBlocked,
  expired: styles.statusExpired,
};

/** 工具状态 → 显示文本 */
const STATUS_LABEL: Record<ToolCall['status'], string> = {
  pending: 'waiting',
  running: 'running',
  success: 'success',
  error: 'error',
  rejected: 'rejected',
  blocked: 'blocked',
  expired: 'expired',
};

/** 风险等级标签 */
const RISK_LABEL: Record<string, string> = {
  low: '低风险',
  medium: '中风险',
  high: '高风险',
};

/** 结果折叠阈值 */
const COLLAPSE_THRESHOLD = 200;

function ToolCallBlock({ toolCall, onAction }: ToolCallBlockProps) {
  const [expanded, setExpanded] = useState(false);
  const { id, toolCallId, name, description, riskLevel, result, status } = toolCall;

  const isPending = status === 'pending' && toolCall.requiresApproval;
  const isBlocked = status === 'blocked';
  const hasResult = !!result;
  const isLongResult = hasResult && result!.length > COLLAPSE_THRESHOLD;

  return (
    <div className={styles.block}>
      {/* 头部：工具名 + 状态 */}
      <div className={styles.header}>
        <span className={styles.icon}>🔧</span>
        <span className={styles.name}>{name}</span>
        {riskLevel && <span className={styles.risk}>{RISK_LABEL[riskLevel]}</span>}
        <span className={clsx(styles.status, STATUS_CLASS[status])}>{STATUS_LABEL[status]}</span>
      </div>

      {/* 描述或参数 */}
      {description && <div className={styles.desc}>{description}</div>}

      {/* 确认按钮（pending + requiresApproval） */}
      {isPending && (
        <div className={styles.actions}>
          <button className={styles.allowBtn} onClick={() => onAction(toolCallId ?? id, 'approve')}>
            Allow
          </button>
          <button className={styles.rejectBtn} onClick={() => onAction(toolCallId ?? id, 'reject')}>
            Reject
          </button>
        </div>
      )}

      {/* 拦截说明 */}
      {isBlocked && <div className={styles.blockedMsg}>命令被安全策略拒绝</div>}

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
