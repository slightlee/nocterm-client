import { useConnectionStore } from '../components/connection/connection-store';
import { useTerminalStore } from '../components/terminal/terminal-store';
import styles from './StatusBar.module.css';

function truncatePath(path: string, maxLen = 64): string {
  if (path.length <= maxLen) return path;
  const half = Math.floor((maxLen - 3) / 2);
  return `${path.slice(0, half)}...${path.slice(-half)}`;
}

function StatusBar() {
  const connections = useConnectionStore((s) => s.connections);
  const sessions = useTerminalStore((s) => s.sessions);
  const activeId = useTerminalStore((s) => s.activeId);

  const connectedCount = connections.filter((conn) => conn.status === 1).length;
  const activeSession = sessions.find((session) => session.connectionId === activeId);
  const statusClass =
    activeSession?.wsStatus === 'open'
      ? styles.green
      : activeSession?.wsStatus === 'connecting'
        ? styles.orange
        : activeSession
          ? styles.red
          : styles.muted;
  const statusTitle = activeSession
    ? `${activeSession.connectionName} ${activeSession.cwd || '~'}`
    : `${connectedCount} 个连接`;

  return (
    <footer className={styles.statusbar}>
      <div className={styles.statusLeft} title={statusTitle}>
        <div className={`${styles.statusDot} ${statusClass}`} />
        {activeSession ? (
          <>
            <span className={styles.sessionName}>{activeSession.connectionName}</span>
            <span className={styles.sessionPath}>{truncatePath(activeSession.cwd || '~')}</span>
          </>
        ) : (
          <span>{connectedCount} 个连接</span>
        )}
      </div>
      <div className={styles.spacer} />
      <div className={styles.statusRight}>
        <span className={styles.statusItem}>UTF-8</span>
        <span className={styles.statusItem}>LF</span>
        <span className={styles.statusItem}>v1.0</span>
      </div>
    </footer>
  );
}

export default StatusBar;
