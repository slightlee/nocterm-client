import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** 应用主题模式。 */
export type Theme = 'light' | 'dark' | 'system';

interface AppState {
  // Theme
  theme: Theme;
  setTheme: (theme: Theme) => void;

  // Panel collapse
  sidebarCollapsed: boolean;
  aiPanelCollapsed: boolean;
  toggleSidebar: () => void;
  toggleAIPanel: () => void;

  // Panel width
  sidebarWidth: number;
  aiPanelWidth: number;
  setSidebarWidth: (width: number) => void;
  setAIPanelWidth: (width: number) => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      // Theme
      theme: 'system',
      setTheme: (theme) => set({ theme }),

      // Panel collapse
      sidebarCollapsed: false,
      aiPanelCollapsed: false,
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      toggleAIPanel: () => set((s) => ({ aiPanelCollapsed: !s.aiPanelCollapsed })),

      // Panel width
      sidebarWidth: 300,
      aiPanelWidth: 360,
      setSidebarWidth: (width) => set({ sidebarWidth: width }),
      setAIPanelWidth: (width) => set({ aiPanelWidth: width }),
    }),
    {
      name: 'app-storage',
      partialize: (state) => ({
        theme: state.theme,
        sidebarCollapsed: state.sidebarCollapsed,
        aiPanelCollapsed: state.aiPanelCollapsed,
        sidebarWidth: state.sidebarWidth,
        aiPanelWidth: state.aiPanelWidth,
      }),
    }
  )
);
