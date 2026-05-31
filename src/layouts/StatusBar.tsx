import styles from './StatusBar.module.css';

function StatusBar() {
  return (
    <footer className={styles.statusbar}>
      <div className={styles.statusItem}>
        <div className={`${styles.statusDot} ${styles.green}`} />
        <span>0 Connected</span>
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
