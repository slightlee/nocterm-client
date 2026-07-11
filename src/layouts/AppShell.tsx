import { lazy, Suspense, useEffect, useMemo } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAppStore } from '../shared/store/useAppStore';
import { useKeyboard } from '../shared/hooks/useKeyboard';
import { useTheme } from '../shared/hooks/useTheme';
import { useAutoCollapse } from '../shared/hooks/useAutoCollapse';
import { useTopWindowDrag } from '../shared/hooks/useWindowDrag';
import ActivityBar from './ActivityBar';
import Sidebar from './Sidebar';
import StatusBar from './StatusBar';
import { ConnectionList } from '../components/connection';
import TerminalTabs from '../components/terminal/TerminalTabs';
import { useTerminalBridge } from '../components/terminal/useTerminalBridge';
import { preloadMonitorView } from '../router/route-preload';
import styles from './AppShell.module.css';

/** 需要显示 Sidebar 的路由 */
const SIDEBAR_ROUTES = ['/connections', '/sftp'];

/** ⌘1~4 对应的路由 */
const ACTIVITY_ROUTES = ['/connections', '/sftp', '/monitor', '/settings'];

const AIPanel = lazy(() => import('./AIPanel'));

/** Sidebar 内容根据路由渲染 */
function SidebarContent() {
  const location = useLocation();
  if (location.pathname.startsWith('/connections')) return <ConnectionList />;
  if (location.pathname.startsWith('/sftp')) return <ConnectionList mode="sftp" />;
  return null;
}

function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const showSidebar = SIDEBAR_ROUTES.some((path) => location.pathname.startsWith(path));
  const showConnections = location.pathname.startsWith('/connections');
  const showSftp = location.pathname.startsWith('/sftp');
  const showMonitor = location.pathname.startsWith('/monitor');
  const showSettings = location.pathname.startsWith('/settings');

  useTheme();
  useAutoCollapse();
  useTerminalBridge();
  const handleTopWindowDrag = useTopWindowDrag();

  useEffect(() => {
    const idleCallback =
      'requestIdleCallback' in window
        ? window.requestIdleCallback(() => preloadMonitorView())
        : globalThis.setTimeout(() => preloadMonitorView(), 1200);

    return () => {
      if ('cancelIdleCallback' in window && typeof idleCallback === 'number') {
        window.cancelIdleCallback(idleCallback);
        return;
      }
      window.clearTimeout(idleCallback);
    };
  }, []);

  const {
    sidebarCollapsed,
    aiPanelCollapsed,
    aiPanelWidth,
    toggleSidebar,
    toggleAIPanel,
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
    <div className={styles.app} onMouseDownCapture={handleTopWindowDrag}>
      {/* 左侧导航栏 — 图标导航 + 头像 */}
      <ActivityBar />

      {/* 二级侧栏 — 搜索 + 连接列表 */}
      {showSidebar && !sidebarCollapsed && (
        <Sidebar>
          <SidebarContent />
        </Sidebar>
      )}

      {/* 主工作区 — Tab 栏 + 终端 + 状态栏 */}
      <section className={styles.workspace}>
        <div
          className={`${styles.terminalWorkspace} ${showConnections ? '' : styles.hiddenWorkspace}`}
        >
          <TerminalTabs isVisible={showConnections} />
        </div>
        {!showConnections && <Outlet />}
        {!showMonitor && !showSettings && <StatusBar />}
      </section>

      {/* AI Agent 面板 */}
      {!showSftp && !showMonitor && !showSettings && !aiPanelCollapsed && (
        <Suspense
          fallback={
            <aside className={styles.aiPanelFallback} style={{ width: aiPanelWidth }}>
              <span>正在加载 Agent...</span>
            </aside>
          }
        >
          <AIPanel defaultWidth={aiPanelWidth} onWidthChange={setAIPanelWidth} />
        </Suspense>
      )}
    </div>
  );
}

export default AppShell;
