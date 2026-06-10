import * as Dialog from '@radix-ui/react-dialog';
import type { ToolConfirmRequest, ToolConfirmAction } from './ai-types';
import styles from './ToolConfirmDialog.module.css';

interface ToolConfirmDialogProps {
  /** 工具确认请求，null 表示不显示 */
  request: ToolConfirmRequest | null;
  /** 用户操作回调 */
  onAction: (action: ToolConfirmAction) => void;
}

/** 风险等级样式映射 */
const RISK_STYLES: Record<string, { label: string; className: string }> = {
  low: { label: 'Low Risk', className: styles.riskLow },
  medium: { label: 'Medium Risk', className: styles.riskMedium },
  high: { label: 'High Risk', className: styles.riskHigh },
};

function ToolConfirmDialog({ request, onAction }: ToolConfirmDialogProps) {
  if (!request) return null;

  const risk = RISK_STYLES[request.riskLevel] ?? RISK_STYLES.low;

  return (
    <Dialog.Root open onOpenChange={(v) => !v && onAction('reject')}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content className={styles.modal}>
          <Dialog.Title className={styles.title}>Tool Call Confirmation</Dialog.Title>
          <Dialog.Description className={styles.desc}>
            The AI wants to execute a tool. Please review and confirm.
          </Dialog.Description>

          <div className={styles.body}>
            <div className={styles.row}>
              <span className={styles.label}>Tool</span>
              <span className={styles.value}>{request.toolName}</span>
            </div>
            {request.connectionName && (
              <div className={styles.row}>
                <span className={styles.label}>Server</span>
                <span className={styles.value}>{request.connectionName}</span>
              </div>
            )}
            <div className={styles.row}>
              <span className={styles.label}>Risk</span>
              <span className={`${styles.riskBadge} ${risk.className}`}>{risk.label}</span>
            </div>
            <div className={styles.argsSection}>
              <span className={styles.label}>Arguments</span>
              <pre className={styles.args}>{request.arguments}</pre>
            </div>
          </div>

          <div className={styles.actions}>
            <button className={styles.rejectBtn} onClick={() => onAction('reject')}>
              Reject
            </button>
            <button className={styles.approveBtn} onClick={() => onAction('approve')}>
              Approve
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default ToolConfirmDialog;
