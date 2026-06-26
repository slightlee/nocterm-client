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
import { showToast } from '../../shared/components/Toast';

interface ConnectionState {
  connections: ServerConnection[];
  selectedId: string | null;
  connectingId: string | null;
  loading: boolean;
  searchQuery: string;
  expandedGroups: Set<string>;

  setSearchQuery: (query: string) => void;
  toggleGroup: (group: string) => void;
  selectConnection: (id: string | null) => void;
  loadConnections: () => Promise<void>;
  addConnection: (dto: ConnectionSaveDTO) => Promise<string>;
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
    set({ loading: true });
    try {
      const connections = await fetchConnections();
      set({ connections, loading: false });
    } catch (err) {
      showToast('error', `加载连接列表失败：${(err as Error).message}`);
      set({ loading: false });
    }
  },

  addConnection: async (dto) => {
    try {
      const connectionId = await createConnection(dto);
      await get().loadConnections();
      showToast('success', '连接已创建');
      return connectionId;
    } catch (err) {
      showToast('error', `创建连接失败：${(err as Error).message}`);
      throw err;
    }
  },

  editConnection: async (dto) => {
    try {
      await updateConnection(dto);
      await get().loadConnections();
      showToast('success', '连接已更新');
    } catch (err) {
      showToast('error', `更新连接失败：${(err as Error).message}`);
      throw err;
    }
  },

  removeConnection: async (id) => {
    try {
      await deleteConnection(id);
      if (get().selectedId === id) set({ selectedId: null });
      await get().loadConnections();
      showToast('success', '连接已删除');
    } catch (err) {
      showToast('error', `删除连接失败：${(err as Error).message}`);
      throw err;
    }
  },

  connectToServer: async (id) => {
    set({ connectingId: id });
    try {
      await connectSession(id);
      await get().loadConnections();
      showToast('success', '连接成功');
    } catch (err) {
      showToast('error', `连接失败：${(err as Error).message}`);
    } finally {
      set({ connectingId: null });
    }
  },

  disconnectFromServer: async (id) => {
    try {
      await disconnectSession(id);
      await get().loadConnections();
      showToast('success', '已断开连接');
    } catch (err) {
      showToast('error', `断开连接失败：${(err as Error).message}`);
    }
  },
}));
