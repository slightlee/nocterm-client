import { Outlet, useLocation } from 'react-router-dom';
import styles from './AppShell.module.css';

/** 需要显示 Sidebar 的路由 */
const SIDEBAR_ROUTES = ['/connections', '/sftp'];

function AppShell() {
  const location = useLocation();
  const showSidebar = SIDEBAR_ROUTES.some((path) => location.pathname.startsWith(path));

  return (
    <div className={styles.app}>
      <header className={styles.topbar}>
        <div className={styles.logo}>N</div>
        <span className={styles.appName}>
          Nocterm <span className={styles.appNameSub}>AI Terminal</span>
        </span>
        {/* Quick Connect — 1.3 TopBar 实现 */}
        <div className={styles.topbarRight}>{/* Toggle buttons — 1.3 TopBar 实现 */}</div>
      </header>

      <div className={styles.main}>
        <nav className={styles.activityBar}>{/* Activity buttons — 1.4 ActivityBar 实现 */}</nav>

        {showSidebar && (
          <>
            <aside className={styles.sidebar}>{/* Sidebar content — 1.5 Sidebar 实现 */}</aside>
            <div className={styles.resizeHandle} />
          </>
        )}

        <section className={styles.content}>
          <Outlet />
        </section>

        <div className={styles.resizeHandle} />

        <aside className={styles.aiPanel}>{/* AI Panel content — 1.6 AIPanel 实现 */}</aside>
      </div>

      <footer className={styles.statusbar}>{/* Status items — 1.7 StatusBar 实现 */}</footer>
    </div>
  );
}

export default AppShell;
