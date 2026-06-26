import { useMemo } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAppStore } from '../shared/store/useAppStore';
import { useKeyboard } from '../shared/hooks/useKeyboard';
import { useTheme } from '../shared/hooks/useTheme';
import { useAutoCollapse } from '../shared/hooks/useAutoCollapse';
import { useTopWindowDrag } from '../shared/hooks/useWindowDrag';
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
  useAutoCollapse();
  const handleTopWindowDrag = useTopWindowDrag();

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
        <Outlet />
        <StatusBar />
      </section>

      {/* AI Agent 面板 */}
      {!aiPanelCollapsed && <AIPanel defaultWidth={aiPanelWidth} onWidthChange={setAIPanelWidth} />}

      <Toast />
    </div>
  );
}

export default AppShell;
