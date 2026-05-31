import { useState, useMemo } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useKeyboard } from '../shared/hooks/useKeyboard';
import TopBar from './TopBar';
import ActivityBar from './ActivityBar';
import Sidebar from './Sidebar';
import AIPanel from './AIPanel';
import StatusBar from './StatusBar';
import styles from './AppShell.module.css';

/** 需要显示 Sidebar 的路由 */
const SIDEBAR_ROUTES = ['/connections', '/sftp'];

/** ⌘1~5 对应的路由 */
const ACTIVITY_ROUTES = ['/connections', '/sftp', '/monitor', '/snippets'];

function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const showSidebar = SIDEBAR_ROUTES.some((path) => location.pathname.startsWith(path));

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [aiPanelCollapsed, setAIPanelCollapsed] = useState(false);

  const shortcuts = useMemo(
    () => [
      {
        key: 'b',
        meta: true,
        handler: () => setSidebarCollapsed((v) => !v),
      },
      {
        key: 'a',
        meta: true,
        shift: true,
        handler: () => setAIPanelCollapsed((v) => !v),
      },
      ...ACTIVITY_ROUTES.map((path, i) => ({
        key: String(i + 1),
        meta: true,
        handler: () => navigate(path),
      })),
    ],
    [navigate]
  );

  useKeyboard(shortcuts);

  return (
    <div className={styles.app}>
      <TopBar
        sidebarCollapsed={sidebarCollapsed}
        aiPanelCollapsed={aiPanelCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
        onToggleAIPanel={() => setAIPanelCollapsed((v) => !v)}
      />

      <div className={styles.main}>
        <ActivityBar />

        {showSidebar && !sidebarCollapsed && (
          <Sidebar>
            <div>{/* Sidebar 内容由路由决定，后续在各 View 中实现 */}</div>
          </Sidebar>
        )}

        <section className={styles.content}>
          <Outlet />
        </section>

        {!aiPanelCollapsed && <AIPanel />}
      </div>

      <StatusBar />
    </div>
  );
}

export default AppShell;
