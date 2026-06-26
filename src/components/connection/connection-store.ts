import { create } from 'zustand';
import type { ConnectionGroup, ServerConnection, ConnectionSaveDTO } from './connection-types';
import {
  createConnectionGroup,
  deleteConnectionGroup,
  updateConnectionGroup,
  fetchConnections,
  fetchConnectionGroups,
  createConnection,
  updateConnection,
  deleteConnection,
  connectSession,
  disconnectSession,
} from './connection-api';
import { showToast } from '../../shared/components/Toast';

const UNGROUPED_ID = '__ungrouped__';

interface ConnectionState {
  connections: ServerConnection[];
  groups: ConnectionGroup[];
  selectedId: string | null;
  connectingId: string | null;
  loading: boolean;
  searchQuery: string;
  expandedGroups: Set<string>;
  groupsInitialized: boolean;

  setSearchQuery: (query: string) => void;
  toggleGroup: (group: string) => void;
  selectConnection: (id: string | null) => void;
  loadConnections: () => Promise<void>;
  addConnection: (dto: ConnectionSaveDTO) => Promise<string>;
  editConnection: (dto: ConnectionSaveDTO) => Promise<void>;
  removeConnection: (id: string) => Promise<void>;
  addGroup: (groupName: string) => Promise<ConnectionGroup>;
  renameGroup: (groupId: string, groupName: string) => Promise<void>;
  removeGroup: (groupId: string) => Promise<void>;
  connectToServer: (id: string) => Promise<void>;
  disconnectFromServer: (id: string) => Promise<void>;
}

export const useConnectionStore = create<ConnectionState>()((set, get) => ({
  connections: [],
  groups: [],
  selectedId: null,
  connectingId: null,
  loading: false,
  searchQuery: '',
  expandedGroups: new Set(),
  groupsInitialized: false,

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
      const [connections, groups] = await Promise.all([
        fetchConnections(),
        fetchConnectionGroups(),
      ]);
      const { expandedGroups, groupsInitialized } = get();
      if (groupsInitialized) {
        set({ connections, groups, loading: false });
        return;
      }

      const nextExpandedGroups = new Set(expandedGroups);
      for (const group of groups) nextExpandedGroups.add(group.groupId);
      for (const connection of connections) {
        nextExpandedGroups.add(connection.groupId || UNGROUPED_ID);
      }

      set({
        connections,
        groups,
        expandedGroups: nextExpandedGroups,
        groupsInitialized: true,
        loading: false,
      });
    } catch (err) {
      showToast('error', `加载连接列表失败：${(err as Error).message}`);
      set({ loading: false });
    }
  },

  addConnection: async (dto) => {
    try {
      const connection = await createConnection(dto);
      await get().loadConnections();
      showToast('success', '连接已创建');
      return connection.connectionId;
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

  addGroup: async (groupName) => {
    try {
      const group = await createConnectionGroup({ groupName });
      await get().loadConnections();
      set((s) => ({ expandedGroups: new Set(s.expandedGroups).add(group.groupId) }));
      showToast('success', '分组已创建');
      return group;
    } catch (err) {
      showToast('error', `创建分组失败：${(err as Error).message}`);
      throw err;
    }
  },

  renameGroup: async (groupId, groupName) => {
    try {
      await updateConnectionGroup({ groupId, groupName });
      await get().loadConnections();
      showToast('success', '分组已重命名');
    } catch (err) {
      showToast('error', `重命名分组失败：${(err as Error).message}`);
      throw err;
    }
  },

  removeGroup: async (groupId) => {
    try {
      await deleteConnectionGroup(groupId);
      await get().loadConnections();
      set((s) => {
        const next = new Set(s.expandedGroups);
        next.delete(groupId);
        return { expandedGroups: next };
      });
      showToast('success', '分组已删除');
    } catch (err) {
      showToast('error', `删除分组失败：${(err as Error).message}`);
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
