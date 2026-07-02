import { create } from 'zustand';
import type { ServerConnection } from '../connection/connection-types';

type SftpSessionStatus = 'connecting' | 'connected' | 'error';

interface SftpSession {
  connectionId: string;
  connectionName: string;
  host: string;
  username: string;
  port: number;
  initialPath: string;
  currentPath: string;
  status: SftpSessionStatus;
  lastError: string | null;
}

interface SftpState {
  sessions: SftpSession[];
  activeId: string | null;
  selectionSummary: {
    scope: 'local' | 'remote' | null;
    count: number;
    totalSize: number | null;
  };
  openSession: (connection: ServerConnection) => void;
  setCurrentPath: (connectionId: string, path: string) => void;
  setSessionStatus: (
    connectionId: string,
    status: SftpSessionStatus,
    lastError?: string | null
  ) => void;
  setSelectionSummary: (summary: SftpState['selectionSummary']) => void;
  setActive: (connectionId: string) => void;
  closeSession: (connectionId: string) => void;
}

function toSftpSession(connection: ServerConnection): SftpSession {
  return {
    connectionId: connection.connectionId,
    connectionName: connection.connectionName,
    host: connection.host,
    username: connection.username,
    port: connection.port,
    initialPath: connection.remoteInitialPath || '/',
    currentPath: connection.remoteInitialPath || '/',
    status: 'connecting',
    lastError: null,
  };
}

export const useSftpStore = create<SftpState>()((set, get) => ({
  sessions: [],
  activeId: null,
  selectionSummary: {
    scope: null,
    count: 0,
    totalSize: null,
  },

  openSession: (connection) => {
    const nextSession = toSftpSession(connection);
    set((state) => {
      const exists = state.sessions.some(
        (session) => session.connectionId === connection.connectionId
      );

      return {
        activeId: connection.connectionId,
        sessions: exists
          ? state.sessions.map((session) =>
              session.connectionId === connection.connectionId
                ? { ...session, status: 'connecting', lastError: null }
                : session
            )
          : [...state.sessions, nextSession],
        selectionSummary: { scope: null, count: 0, totalSize: null },
      };
    });
  },

  setCurrentPath: (connectionId, path) => {
    set((state) => ({
      sessions: state.sessions.map((session) =>
        session.connectionId === connectionId ? { ...session, currentPath: path } : session
      ),
    }));
  },

  setSessionStatus: (connectionId, status, lastError = null) => {
    set((state) => ({
      sessions: state.sessions.map((session) =>
        session.connectionId === connectionId ? { ...session, status, lastError } : session
      ),
    }));
  },

  setSelectionSummary: (selectionSummary) => set({ selectionSummary }),

  setActive: (connectionId) => set({ activeId: connectionId }),

  closeSession: (connectionId) => {
    const { sessions, activeId } = get();
    const remaining = sessions.filter((session) => session.connectionId !== connectionId);
    const nextActiveId =
      activeId === connectionId
        ? (remaining[remaining.length - 1]?.connectionId ?? null)
        : activeId;

    set({
      sessions: remaining,
      activeId: nextActiveId,
      selectionSummary: { scope: null, count: 0, totalSize: null },
    });
  },
}));
