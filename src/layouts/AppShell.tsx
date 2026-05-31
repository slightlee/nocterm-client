import { useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import TopBar from './TopBar';
import styles from './AppShell.module.css';

/** 需要显示 Sidebar 的路由 */
const SIDEBAR_ROUTES = ['/connections', '/sftp'];

function AppShell() {
  const location = useLocation();
  const showSidebar = SIDEBAR_ROUTES.some((path) => location.pathname.startsWith(path));

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [aiPanelCollapsed, setAIPanelCollapsed] = useState(false);

  return (
    <div className={styles.app}>
      <TopBar
        sidebarCollapsed={sidebarCollapsed}
        aiPanelCollapsed={aiPanelCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
        onToggleAIPanel={() => setAIPanelCollapsed((v) => !v)}
      />

      <div className={styles.main}>
        <nav className={styles.activityBar}>{/* Activity buttons — 1.4 ActivityBar 实现 */}</nav>

        {showSidebar && !sidebarCollapsed && (
          <>
            <aside className={styles.sidebar}>{/* Sidebar content — 1.5 Sidebar 实现 */}</aside>
            <div className={styles.resizeHandle} />
          </>
        )}

        <section className={styles.content}>
          <Outlet />
        </section>

        <div className={styles.resizeHandle} />

        {!aiPanelCollapsed && (
          <aside className={styles.aiPanel}>{/* AI Panel content — 1.6 AIPanel 实现 */}</aside>
        )}
      </div>

      <footer className={styles.statusbar}>{/* Status items — 1.7 StatusBar 实现 */}</footer>
    </div>
  );
}

export default AppShell;
