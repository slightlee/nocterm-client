import { useMemo } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAppStore } from '../shared/store/useAppStore';
import { useKeyboard } from '../shared/hooks/useKeyboard';
import { useTheme } from '../shared/hooks/useTheme';
import TopBar from './TopBar';
import ActivityBar from './ActivityBar';
import Sidebar from './Sidebar';
import AIPanel from './AIPanel';
import StatusBar from './StatusBar';
import Toast from '../shared/components/Toast';
import { ConnectionList } from '../components/connection';
import styles from './AppShell.module.css';

/** 需要显示 Sidebar 的路由 */
const SIDEBAR_ROUTES = ['/connections', '/sftp'];

/** ⌘1~5 对应的路由 */
const ACTIVITY_ROUTES = ['/connections', '/sftp', '/monitor', '/snippets'];

/** Sidebar 内容根据路由渲染 */
function SidebarContent() {
  const location = useLocation();
  if (location.pathname.startsWith('/connections')) return <ConnectionList />;
  return null;
}

function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const showSidebar = SIDEBAR_ROUTES.some((path) => location.pathname.startsWith(path));

  useTheme();

  const {
    sidebarCollapsed,
    aiPanelCollapsed,
    sidebarWidth,
    aiPanelWidth,
    toggleSidebar,
    toggleAIPanel,
    setSidebarWidth,
    setAIPanelWidth,
  } = useAppStore();

  const shortcuts = useMemo(
    () => [
      { key: 'b', meta: true, handler: toggleSidebar },
      { key: 'a', meta: true, shift: true, handler: toggleAIPanel },
      ...ACTIVITY_ROUTES.map((path, i) => ({
        key: String(i + 1),
        meta: true,
        handler: () => navigate(path),
      })),
    ],
    [navigate, toggleSidebar, toggleAIPanel]
  );

  useKeyboard(shortcuts);

  return (
    <div className={styles.app}>
      <TopBar
        sidebarCollapsed={sidebarCollapsed}
        aiPanelCollapsed={aiPanelCollapsed}
        onToggleSidebar={toggleSidebar}
        onToggleAIPanel={toggleAIPanel}
      />

      <div className={styles.main}>
        <ActivityBar />

        {showSidebar && !sidebarCollapsed && (
          <Sidebar defaultWidth={sidebarWidth} onWidthChange={setSidebarWidth}>
            <SidebarContent />
          </Sidebar>
        )}

        <section className={styles.content}>
          <Outlet />
        </section>

        {!aiPanelCollapsed && (
          <AIPanel defaultWidth={aiPanelWidth} onWidthChange={setAIPanelWidth} />
        )}
      </div>

      <StatusBar />
      <Toast />
    </div>
  );
}

export default AppShell;
