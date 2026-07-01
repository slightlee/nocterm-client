import { create } from 'zustand';
import type { ConnectionGroup, ServerConnection, ConnectionSaveDTO } from './connection-types';
import { isConnectionReady } from './connection-types';
import {
  createLocalConnectionGroup,
  listLocalConnectionGroups,
  listLocalConnections,
  moveLocalConnection,
  removeLocalConnection,
  removeLocalConnectionGroup,
  renameLocalConnectionGroup,
  saveLocalConnection,
} from './local-connection-api';

const UNGROUPED_ID = '__ungrouped__';

function mergeRuntimeConnectionState(
  connections: ServerConnection[],
  currentConnections: ServerConnection[]
): ServerConnection[] {
  return connections.map((connection) => {
    const current = currentConnections.find(
      (item) => item.connectionId === connection.connectionId
    );
    if (!current) return connection;

    return {
      ...connection,
      status: current.status,
      lastError: current.lastError ?? null,
    };
  });
}

interface ConnectionState {
  connections: ServerConnection[];
  groups: ConnectionGroup[];
  selectedId: string | null;
  connectingId: string | null;
  loading: boolean;
  loadError: string;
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
  moveConnection: (id: string, groupId: string | null, sortOrder: number) => Promise<void>;
  addGroup: (groupName: string) => Promise<ConnectionGroup>;
  renameGroup: (groupId: string, groupName: string) => Promise<void>;
  removeGroup: (groupId: string) => Promise<void>;
  connectToServer: (id: string) => Promise<void>;
  disconnectFromServer: (id: string) => Promise<void>;
  markConnectionDisconnected: (id: string) => void;
  setConnectionLastError: (id: string, message: string) => void;
  clearConnectionLastError: (id: string) => void;
}

export const useConnectionStore = create<ConnectionState>()((set, get) => ({
  connections: [],
  groups: [],
  selectedId: null,
  connectingId: null,
  loading: false,
  loadError: '',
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
        listLocalConnections(),
        listLocalConnectionGroups(),
      ]);
      const { expandedGroups, groupsInitialized } = get();
      if (groupsInitialized) {
        const currentConnections = get().connections;
        set({
          connections: mergeRuntimeConnectionState(connections, currentConnections),
          groups,
          loading: false,
          loadError: '',
        });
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
        loadError: '',
      });
    } catch (err) {
      set({ loading: false, loadError: `加载连接列表失败：${(err as Error).message}` });
    }
  },

  addConnection: async (dto) => {
    const connection = await saveLocalConnection(dto);
    await get().loadConnections();
    return connection.connectionId;
  },

  editConnection: async (dto) => {
    await saveLocalConnection(dto);
    await get().loadConnections();
    if (dto.connectionId) {
      get().clearConnectionLastError(dto.connectionId);
    }
  },

  removeConnection: async (id) => {
    await removeLocalConnection(id);
    if (get().selectedId === id) set({ selectedId: null });
    await get().loadConnections();
  },

  moveConnection: async (id, groupId, sortOrder) => {
    await moveLocalConnection(id, groupId, sortOrder);
    await get().loadConnections();
  },

  addGroup: async (groupName) => {
    const group = await createLocalConnectionGroup(groupName);
    await get().loadConnections();
    set((s) => ({ expandedGroups: new Set(s.expandedGroups).add(group.groupId) }));
    return group;
  },

  renameGroup: async (groupId, groupName) => {
    await renameLocalConnectionGroup(groupId, groupName);
    await get().loadConnections();
  },

  removeGroup: async (groupId) => {
    await removeLocalConnectionGroup(groupId);
    await get().loadConnections();
    set((s) => {
      const next = new Set(s.expandedGroups);
      next.delete(groupId);
      return { expandedGroups: next };
    });
  },

  connectToServer: async (id) => {
    const connection = get().connections.find((item) => item.connectionId === id);
    if (!connection) {
      throw new Error('连接配置不存在');
    }
    if (!isConnectionReady(connection)) {
      return;
    }

    set({ connectingId: id });
    set((state) => ({
      connections: state.connections.map((item) =>
        item.connectionId === id ? { ...item, status: 1, lastError: null } : item
      ),
    }));
    set({ connectingId: null });
  },

  disconnectFromServer: async (id) => {
    set((state) => ({
      connections: state.connections.map((item) =>
        item.connectionId === id ? { ...item, status: 0 } : item
      ),
    }));
  },

  markConnectionDisconnected: (id) => {
    set((state) => ({
      connections: state.connections.map((item) =>
        item.connectionId === id ? { ...item, status: 0 } : item
      ),
    }));
  },

  setConnectionLastError: (id, message) => {
    set((state) => ({
      connections: state.connections.map((item) =>
        item.connectionId === id ? { ...item, status: 0, lastError: message } : item
      ),
    }));
  },

  clearConnectionLastError: (id) => {
    set((state) => ({
      connections: state.connections.map((item) =>
        item.connectionId === id ? { ...item, lastError: null } : item
      ),
    }));
  },
}));
