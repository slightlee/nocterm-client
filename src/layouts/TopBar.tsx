import styles from './TopBar.module.css';

interface TopBarProps {
  sidebarCollapsed: boolean;
  aiPanelCollapsed: boolean;
  onToggleSidebar: () => void;
  onToggleAIPanel: () => void;
}

function TopBar({
  sidebarCollapsed,
  aiPanelCollapsed,
  onToggleSidebar,
  onToggleAIPanel,
}: TopBarProps) {
  return (
    <header className={styles.topbar}>
      <div className={styles.logo}>N</div>
      <span className={styles.appName}>
        Nocterm <span className={styles.appNameSub}>AI Terminal</span>
      </span>

      <div className={styles.quickConnect}>
        <input
          type="text"
          className={styles.quickConnectInput}
          placeholder="user@host:port — Quick Connect"
          spellCheck={false}
        />
      </div>

      <div className={styles.topbarRight}>
        <button
          className={`${styles.topbarBtn} ${!sidebarCollapsed ? styles.active : ''}`}
          title="Toggle Sidebar (⌘B)"
          onClick={onToggleSidebar}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <rect
              x="4.5"
              y="4.5"
              width="5"
              height="15"
              rx="1"
              stroke="none"
              className={styles.panelSide}
            />
          </svg>
        </button>
        <button
          className={`${styles.topbarBtn} ${!aiPanelCollapsed ? styles.active : ''}`}
          title="Toggle Nocterm Panel (⌘⇧A)"
          onClick={onToggleAIPanel}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <rect
              x="14.5"
              y="4.5"
              width="5"
              height="15"
              rx="1"
              stroke="none"
              className={styles.panelSide}
            />
          </svg>
        </button>
      </div>
    </header>
  );
}

export default TopBar;
