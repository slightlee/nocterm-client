import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { DEFAULT_PANEL_WIDTHS } from '../config/runtime-defaults';

/** 应用主题模式。 */
export type Theme = 'light' | 'dark' | 'system';

interface AppState {
  // Appearance
  theme: Theme;
  terminalFont: string;
  setTheme: (theme: Theme) => void;
  setTerminalFont: (terminalFont: string) => void;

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
      // Appearance
      theme: 'system',
      terminalFont: 'SF Mono',
      setTheme: (theme) => set({ theme }),
      setTerminalFont: (terminalFont) => set({ terminalFont }),

      // Panel collapse
      sidebarCollapsed: false,
      aiPanelCollapsed: false,
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      toggleAIPanel: () => set((s) => ({ aiPanelCollapsed: !s.aiPanelCollapsed })),

      // Panel width
      sidebarWidth: DEFAULT_PANEL_WIDTHS.sidebar,
      aiPanelWidth: DEFAULT_PANEL_WIDTHS.aiPanel,
      setSidebarWidth: (width) => set({ sidebarWidth: width }),
      setAIPanelWidth: (width) => set({ aiPanelWidth: width }),
    }),
    {
      name: 'app-storage',
      partialize: (state) => ({
        theme: state.theme,
        terminalFont: state.terminalFont,
        sidebarCollapsed: state.sidebarCollapsed,
        aiPanelCollapsed: state.aiPanelCollapsed,
        sidebarWidth: state.sidebarWidth,
        aiPanelWidth: state.aiPanelWidth,
      }),
    }
  )
);
