import { create } from 'zustand';
import type { ServerConnection, ConnectionSaveDTO } from './connection-types';
import {
  fetchConnections,
  createConnection,
  updateConnection,
  deleteConnection,
  connectSession,
  disconnectSession,
} from './connection-api';

interface ConnectionState {
  connections: ServerConnection[];
  selectedId: string | null;
  connectingId: string | null;
  loading: boolean;
  error: string | null;
  searchQuery: string;
  expandedGroups: Set<string>;

  setSearchQuery: (query: string) => void;
  toggleGroup: (group: string) => void;
  selectConnection: (id: string | null) => void;
  loadConnections: () => Promise<void>;
  addConnection: (dto: ConnectionSaveDTO) => Promise<void>;
  editConnection: (dto: ConnectionSaveDTO) => Promise<void>;
  removeConnection: (id: string) => Promise<void>;
  connectToServer: (id: string) => Promise<void>;
  disconnectFromServer: (id: string) => Promise<void>;
}

export const useConnectionStore = create<ConnectionState>()((set, get) => ({
  connections: [],
  selectedId: null,
  connectingId: null,
  loading: false,
  error: null,
  searchQuery: '',
  expandedGroups: new Set(['Default']),

  setSearchQuery: (query) => set({ searchQuery: query }),

  toggleGroup: (group) =>
    set((s) => {
      const next = new Set(s.expandedGroups);
      if (next.has(group)) {
        next.delete(group);
      } else {
        next.add(group);
      }
      return { expandedGroups: next };
    }),

  selectConnection: (id) => set({ selectedId: id }),

  loadConnections: async () => {
    set({ loading: true, error: null });
    try {
      const connections = await fetchConnections();
      set({ connections, loading: false });
    } catch (err) {
      set({ error: (err as Error).message, loading: false });
    }
  },

  addConnection: async (dto) => {
    await createConnection(dto);
    await get().loadConnections();
  },

  editConnection: async (dto) => {
    await updateConnection(dto);
    await get().loadConnections();
  },

  removeConnection: async (id) => {
    await deleteConnection(id);
    if (get().selectedId === id) set({ selectedId: null });
    await get().loadConnections();
  },

  connectToServer: async (id) => {
    set({ connectingId: id, error: null });
    try {
      await connectSession(id);
      await get().loadConnections();
    } catch (err) {
      set({ error: (err as Error).message });
    } finally {
      set({ connectingId: null });
    }
  },

  disconnectFromServer: async (id) => {
    set({ error: null });
    try {
      await disconnectSession(id);
      await get().loadConnections();
    } catch (err) {
      set({ error: (err as Error).message });
    }
  },
}));
