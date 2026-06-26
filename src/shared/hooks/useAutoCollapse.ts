import { useEffect } from 'react';
import { useAppStore } from '../store/useAppStore';

/** 布局阈值（与 layout.css 变量保持一致） */
const ACTIVITY_BAR = 68;
const SIDEBAR_MIN = 200;
const AI_PANEL_MIN = 340;
const WORKSPACE_MIN = 480;

/** AI 面板应折叠的窗口宽度阈值（低于此值空间不足以同时容纳全部面板） */
const COLLAPSE_AI_THRESHOLD = ACTIVITY_BAR + SIDEBAR_MIN + WORKSPACE_MIN + AI_PANEL_MIN;
/** Sidebar 也应折叠的窗口宽度阈值 */
const COLLAPSE_SIDEBAR_THRESHOLD = ACTIVITY_BAR + WORKSPACE_MIN;

/**
 * 监听窗口尺寸，空间不足时自动折叠 AI 面板 / Sidebar。
 *
 * 自动逻辑只在空间不足时折叠，不在空间恢复时自动展开，避免和用户手动操作互相抢状态。
 */
export function useAutoCollapse() {
  useEffect(() => {
    const collapseAI = () => {
      const store = useAppStore.getState();
      if (!store.aiPanelCollapsed) {
        store.toggleAIPanel();
      }
    };

    const collapseSidebar = () => {
      const store = useAppStore.getState();
      if (!store.sidebarCollapsed) {
        store.toggleSidebar();
      }
    };

    const check = () => {
      const w = window.innerWidth;
      if (w < COLLAPSE_AI_THRESHOLD) collapseAI();
      if (w < COLLAPSE_SIDEBAR_THRESHOLD) collapseSidebar();
    };

    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);
}
