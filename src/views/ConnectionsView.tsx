import { useTerminalStore } from '../components/terminal/terminal-store';
import { useTerminalBridge } from '../components/terminal/useTerminalBridge';
import TerminalTabs from '../components/terminal/TerminalTabs';
import styles from './ConnectionsView.module.css';

function ConnectionsView() {
  useTerminalBridge();
  const sessions = useTerminalStore((s) => s.sessions);

  if (sessions.length > 0) {
    return <TerminalTabs />;
  }

  return (
    <div className={styles.emptyState}>
      <svg
        className={styles.emptyIcon}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        <rect x="2" y="3" width="20" height="18" rx="2" />
        <polyline points="6 9 10 13 6 17" />
        <line x1="14" y1="17" x2="18" y2="17" />
      </svg>
      <div className={styles.emptyTitle}>No Terminal</div>
      <div className={styles.emptyDesc}>
        Select a connection from the sidebar or use Quick Connect to start a session.
      </div>
    </div>
  );
}

export default ConnectionsView;
