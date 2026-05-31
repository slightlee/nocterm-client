import { useResize } from '../shared/hooks/useResize';
import ResizeHandle from '../shared/components/ResizeHandle';
import styles from './AIPanel.module.css';

interface AIPanelProps {
  children?: React.ReactNode;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  onWidthChange?: (width: number) => void;
}

function AIPanel({
  children,
  defaultWidth = 400,
  minWidth = 340,
  maxWidth = 600,
  onWidthChange,
}: AIPanelProps) {
  const { width, handleMouseDown, resetWidth } = useResize({
    defaultWidth,
    minWidth,
    maxWidth,
    direction: 'left',
    onWidthChange,
  });

  return (
    <aside className={styles.aiPanel} style={{ width }}>
      <ResizeHandle onMouseDown={handleMouseDown} onDoubleClick={resetWidth} />
      <div className={styles.inner}>
        {/* Header */}
        <div className={styles.header}>
          <div className={styles.headerTitle}>
            <div className={styles.logo}>N</div>
            Nocterm
            <span className={styles.badge}>BETA</span>
          </div>
          <div className={styles.headerActions}>
            <button className={styles.headerBtn} title="History">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
            </button>
            <button className={styles.headerBtn} title="New Chat">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25z" />
                <path d="M20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" />
              </svg>
            </button>
          </div>
        </div>

        {/* Messages area */}
        <div className={styles.messages}>
          {children || (
            <div className={styles.emptyState}>
              <div className={styles.emptyIcon}>✦</div>
              <div className={styles.emptyText}>Ask Nocterm anything</div>
            </div>
          )}
        </div>

        {/* Input area */}
        <div className={styles.inputArea}>
          <div className={styles.inputBox}>
            <textarea className={styles.input} placeholder="Ask Nocterm anything..." rows={1} />
            <div className={styles.inputControls}>
              <span className={styles.inputHint}>Enter to send</span>
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}

export default AIPanel;
