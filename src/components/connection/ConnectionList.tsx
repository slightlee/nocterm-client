import { useEffect, useMemo, useCallback, useState, useRef } from 'react';
import { useConnectionStore } from './connection-store';
import type { ConnectionSaveDTO, ServerConnection } from './connection-types';
import { getConnectionCredentialNotice, isConnectionReady } from './connection-types';
import ConnectionGroup from './ConnectionGroup';
import ConnectionItem from './ConnectionItem';
import NewConnectionModal from './NewConnectionModal';
import {
  exportLocalConnectionsToFile,
  importConnectionsFromSshConfigFile,
  importLocalConnectionsFromFile,
} from './local-connection-api';
import styles from './ConnectionList.module.css';

const UNGROUPED_ID = '__ungrouped__';
const UNGROUPED_NAME = '未分组';

interface ConnectionGroupView {
  groupId: string;
  groupName: string;
  connections: ServerConnection[];
}

type DropPosition = 'before' | 'after' | 'end';

interface DropTarget {
  groupId: string;
  connectionId?: string;
  position: DropPosition;
}

interface DragState {
  connectionId: string;
  started: boolean;
  startX: number;
  startY: number;
}

const DRAG_START_THRESHOLD = 4;

function getConnectionSortValue(connection: ServerConnection, fallbackIndex = 0) {
  if (typeof connection.sortOrder === 'number') return connection.sortOrder;
  return fallbackIndex * 1000;
}

/** 按后端分组信息组织连接列表 */
function groupConnections(
  connections: ServerConnection[],
  groups: { groupId: string; groupName: string }[]
): ConnectionGroupView[] {
  const groupMap = new Map<string, ConnectionGroupView>();

  for (const group of groups) {
    groupMap.set(group.groupId, {
      groupId: group.groupId,
      groupName: group.groupName,
      connections: [],
    });
  }

  for (const connection of connections) {
    const groupId = connection.groupId || UNGROUPED_ID;
    const groupName = connection.groupName || UNGROUPED_NAME;
    if (!groupMap.has(groupId)) {
      groupMap.set(groupId, { groupId, groupName, connections: [] });
    }
    groupMap.get(groupId)!.connections.push(connection);
  }

  return Array.from(groupMap.values())
    .map((group) => ({
      ...group,
      connections: group.connections
        .map((connection, index) => ({ connection, index }))
        .sort(
          (a, b) =>
            getConnectionSortValue(a.connection, a.index) -
            getConnectionSortValue(b.connection, b.index)
        )
        .map(({ connection }) => connection),
    }))
    .filter((group) => group.connections.length > 0 || group.groupId !== UNGROUPED_ID);
}

function getNextGroupName(groups: { groupName: string }[]) {
  const existingNames = new Set(groups.map((group) => group.groupName));
  const baseName = '新建分组';
  if (!existingNames.has(baseName)) return baseName;

  let index = 2;
  while (existingNames.has(`${baseName} ${index}`)) {
    index += 1;
  }
  return `${baseName} ${index}`;
}

function getErrorMessage(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

function resolveDropSortOrder(
  connections: ServerConnection[],
  draggingId: string,
  targetConnectionId: string | undefined,
  position: DropPosition
) {
  const list = connections.filter((connection) => connection.connectionId !== draggingId);
  let insertIndex = list.length;

  if (targetConnectionId && position !== 'end') {
    const targetIndex = list.findIndex(
      (connection) => connection.connectionId === targetConnectionId
    );
    if (targetIndex >= 0) {
      insertIndex = position === 'before' ? targetIndex : targetIndex + 1;
    }
  }

  const previous = list[insertIndex - 1];
  const next = list[insertIndex];
  const previousOrder = previous ? getConnectionSortValue(previous) : null;
  const nextOrder = next ? getConnectionSortValue(next) : null;

  if (previousOrder !== null && nextOrder !== null) return (previousOrder + nextOrder) / 2;
  if (previousOrder !== null) return previousOrder + 1000;
  if (nextOrder !== null) return nextOrder - 1000;
  return Date.now();
}

function ConnectionList() {
  const {
    connections,
    groups: connectionGroups,
    loading,
    loadError,
    connectingId,
    selectedId,
    searchQuery,
    expandedGroups,
    setSearchQuery,
    toggleGroup,
    loadConnections,
    selectConnection,
    connectToServer,
    setConnectionLastError,
    disconnectFromServer,
    removeConnection,
    moveConnection,
    addConnection,
    addGroup,
    renameGroup,
    removeGroup,
  } = useConnectionStore();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ServerConnection | null>(null);
  const [modalInitialValues, setModalInitialValues] = useState<Partial<ConnectionSaveDTO>>({});
  const [modalCredentialNotice, setModalCredentialNotice] = useState('');
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [backupMenuOpen, setBackupMenuOpen] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const dragStateRef = useRef<DragState | null>(null);
  const dropTargetRef = useRef<DropTarget | null>(null);
  const suppressNextClickRef = useRef(false);
  const backupMenuRef = useRef<HTMLDivElement>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadConnections();
  }, [loadConnections]);

  useEffect(() => {
    dragStateRef.current = dragState;
  }, [dragState]);

  useEffect(() => {
    dropTargetRef.current = dropTarget;
  }, [dropTarget]);

  // Close backup menu on outside click
  useEffect(() => {
    if (!backupMenuOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (backupMenuRef.current && !backupMenuRef.current.contains(e.target as Node)) {
        setBackupMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [backupMenuOpen]);

  // Close context menu on outside click
  useEffect(() => {
    if (!contextMenu) return;
    const handleClick = () => setContextMenu(null);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [contextMenu]);

  const filtered = useMemo(() => {
    if (!searchQuery) return connections;
    const q = searchQuery.toLowerCase();
    return connections.filter(
      (c) =>
        c.connectionName.toLowerCase().includes(q) ||
        c.host.toLowerCase().includes(q) ||
        c.username.toLowerCase().includes(q)
    );
  }, [connections, searchQuery]);

  const groups = useMemo(
    () => groupConnections(filtered, connectionGroups),
    [connectionGroups, filtered]
  );
  const visibleGroups = useMemo(() => {
    if (!dragState?.started || groups.some((group) => group.groupId === UNGROUPED_ID)) {
      return groups;
    }
    return [{ groupId: UNGROUPED_ID, groupName: UNGROUPED_NAME, connections: [] }, ...groups];
  }, [dragState, groups]);

  const handleClick = useCallback(
    (conn: ServerConnection) => {
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        return;
      }
      selectConnection(conn.connectionId);
    },
    [selectConnection]
  );

  const setCurrentDropTarget = useCallback((target: DropTarget | null) => {
    dropTargetRef.current = target;
    setDropTarget(target);
  }, []);

  const handleConnectionDrop = useCallback(
    async (target: DropTarget) => {
      const currentDrag = dragStateRef.current;
      if (!currentDrag) return;
      const source = connections.find(
        (connection) => connection.connectionId === currentDrag.connectionId
      );
      const targetGroup = visibleGroups.find((group) => group.groupId === target.groupId);
      if (!source || !targetGroup) return;

      const nextGroupId = target.groupId === UNGROUPED_ID ? null : target.groupId;
      const sortOrder = resolveDropSortOrder(
        targetGroup.connections,
        currentDrag.connectionId,
        target.connectionId,
        target.position
      );

      try {
        setActionError('');
        setActionMessage('');
        await moveConnection(currentDrag.connectionId, nextGroupId, sortOrder);
      } catch (err) {
        setActionError(`移动连接失败：${getErrorMessage(err)}`);
      } finally {
        setDragState(null);
        dragStateRef.current = null;
        setCurrentDropTarget(null);
      }
    },
    [connections, moveConnection, setCurrentDropTarget, visibleGroups]
  );

  const updateDropTargetFromPoint = useCallback(
    (clientX: number, clientY: number) => {
      const currentDrag = dragStateRef.current;
      if (!currentDrag) return;
      const element = document.elementFromPoint(clientX, clientY);
      if (!(element instanceof HTMLElement)) {
        setCurrentDropTarget(null);
        return;
      }

      const item = element.closest<HTMLElement>('[data-connection-id]');
      if (item) {
        const connectionId = item.dataset.connectionId;
        if (!connectionId || connectionId === currentDrag.connectionId) {
          setCurrentDropTarget(null);
          return;
        }

        const group = item.closest<HTMLElement>('[data-connection-group-id]');
        const groupId = group?.dataset.connectionGroupId;
        if (!groupId) {
          setCurrentDropTarget(null);
          return;
        }

        const rect = item.getBoundingClientRect();
        setCurrentDropTarget({
          groupId,
          connectionId,
          position: clientY < rect.top + rect.height / 2 ? 'before' : 'after',
        });
        return;
      }

      const group = element.closest<HTMLElement>('[data-connection-group-id]');
      const groupId = group?.dataset.connectionGroupId;
      setCurrentDropTarget(groupId ? { groupId, position: 'end' } : null);
    },
    [setCurrentDropTarget]
  );

  useEffect(() => {
    if (!dragState) return;

    const handlePointerMove = (event: PointerEvent) => {
      const distance = Math.hypot(
        event.clientX - dragState.startX,
        event.clientY - dragState.startY
      );
      if (!dragState.started && distance < DRAG_START_THRESHOLD) return;

      event.preventDefault();
      if (!dragState.started) {
        setDragState((current) => {
          if (current?.connectionId !== dragState.connectionId) return current;
          const next = { ...current, started: true };
          dragStateRef.current = next;
          return next;
        });
      }
      updateDropTargetFromPoint(event.clientX, event.clientY);
    };

    const handlePointerUp = (event: PointerEvent) => {
      const currentDrag = dragStateRef.current;
      if (currentDrag?.started) {
        updateDropTargetFromPoint(event.clientX, event.clientY);
      }
      const currentTarget = dropTargetRef.current;
      if (currentDrag?.started && currentTarget) {
        suppressNextClickRef.current = true;
        void handleConnectionDrop(currentTarget);
        return;
      }
      if (currentDrag?.started) {
        suppressNextClickRef.current = true;
      }
      setDragState(null);
      dragStateRef.current = null;
      setCurrentDropTarget(null);
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handlePointerUp, { once: true });
    window.addEventListener('pointercancel', handlePointerUp, { once: true });

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [dragState, handleConnectionDrop, setCurrentDropTarget, updateDropTargetFromPoint]);

  const handleEdit = useCallback((conn: ServerConnection, notice = '') => {
    setActionError('');
    setActionMessage('');
    setEditing(conn);
    setModalCredentialNotice(notice);
    setModalOpen(true);
  }, []);

  const handleCredentialRequired = useCallback(
    (conn: ServerConnection) => {
      handleEdit(conn, getConnectionCredentialNotice(conn));
    },
    [handleEdit]
  );

  const handleDoubleClick = useCallback(
    (conn: ServerConnection) => {
      selectConnection(conn.connectionId);
      if (!isConnectionReady(conn)) {
        handleCredentialRequired(conn);
        return;
      }
      if (conn.status !== 1) {
        connectToServer(conn.connectionId).catch((err: unknown) => {
          const message = getErrorMessage(err);
          setActionMessage('');
          setActionError(`连接失败：${message}`);
          setConnectionLastError(conn.connectionId, message);
        });
      }
    },
    [connectToServer, handleCredentialRequired, selectConnection, setConnectionLastError]
  );

  const handleConnect = useCallback(
    (conn: ServerConnection) => {
      selectConnection(conn.connectionId);
      if (!isConnectionReady(conn)) {
        handleCredentialRequired(conn);
        return;
      }
      if (conn.status !== 1) {
        connectToServer(conn.connectionId).catch((err: unknown) => {
          const message = getErrorMessage(err);
          setActionMessage('');
          setActionError(`连接失败：${message}`);
          setConnectionLastError(conn.connectionId, message);
        });
      }
    },
    [connectToServer, handleCredentialRequired, selectConnection, setConnectionLastError]
  );

  const handleNew = useCallback((groupId?: string) => {
    setActionError('');
    setActionMessage('');
    setEditing(null);
    setModalCredentialNotice('');
    setModalInitialValues(groupId ? { groupId } : {});
    setModalOpen(true);
  }, []);

  const handleDelete = useCallback(
    async (conn: ServerConnection) => {
      try {
        setActionError('');
        setActionMessage('');
        if (conn.status === 1) {
          await disconnectFromServer(conn.connectionId);
        }
        await removeConnection(conn.connectionId);
      } catch (err) {
        setActionMessage('');
        setActionError(`删除连接失败：${getErrorMessage(err)}`);
      }
    },
    [disconnectFromServer, removeConnection]
  );

  const handleClone = useCallback(
    async (conn: ServerConnection) => {
      try {
        setActionError('');
        setActionMessage('');
        await addConnection({
          connectionName: `${conn.connectionName} (copy)`,
          host: conn.host,
          port: conn.port,
          username: conn.username,
          authType: conn.authType,
          credentialKind: conn.credentialKind,
          executionTarget: conn.executionTarget,
          remoteInitialPath: conn.remoteInitialPath || '',
          sortOrder: Date.now(),
          password: '',
          groupId: conn.groupId ?? undefined,
          remark: conn.remark || '',
        });
      } catch (err) {
        setActionMessage('');
        setActionError(`克隆连接失败：${getErrorMessage(err)}`);
      }
    },
    [addConnection]
  );

  const handleCreateGroup = useCallback(async () => {
    try {
      setActionError('');
      setActionMessage('');
      const group = await addGroup(getNextGroupName(connectionGroups));
      setEditingGroupId(group.groupId);
    } catch (err) {
      setActionMessage('');
      setActionError(`创建分组失败：${getErrorMessage(err)}`);
    }
  }, [addGroup, connectionGroups]);

  const handleRenameGroup = useCallback(
    async (groupId: string, groupName: string) => {
      try {
        setActionError('');
        setActionMessage('');
        await renameGroup(groupId, groupName);
        setEditingGroupId(null);
      } catch (err) {
        setActionMessage('');
        setActionError(`重命名分组失败：${getErrorMessage(err)}`);
      }
    },
    [renameGroup]
  );

  const handleDeleteGroup = useCallback(
    async (groupId: string, groupName: string, count: number) => {
      if (groupId === UNGROUPED_ID) return;
      if (count > 0) {
        window.alert('请先移走或删除该分组下的连接');
        return;
      }
      if (!window.confirm(`确定删除分组「${groupName}」吗？`)) return;
      try {
        setActionError('');
        setActionMessage('');
        await removeGroup(groupId);
      } catch (err) {
        setActionMessage('');
        setActionError(`删除分组失败：${getErrorMessage(err)}`);
      }
    },
    [removeGroup]
  );

  const handleExportConnections = useCallback(async () => {
    setBackupMenuOpen(false);
    setActionError('');
    setActionMessage('');
    try {
      const path = await exportLocalConnectionsToFile();
      if (path) {
        setActionMessage('连接配置已导出。敏感凭据不会写入备份文件。');
      }
    } catch (err) {
      setActionError(`导出连接配置失败：${getErrorMessage(err)}`);
    }
  }, []);

  const handleImportConnections = useCallback(async () => {
    setBackupMenuOpen(false);
    setActionError('');
    setActionMessage('');
    try {
      const result = await importLocalConnectionsFromFile();
      if (!result) return;
      await loadConnections();
      setActionMessage(
        `已导入 ${result.connections} 个连接、${result.groups} 个分组。敏感凭据需要在本机重新绑定。`
      );
    } catch (err) {
      setActionError(`导入连接配置失败：${getErrorMessage(err)}`);
    }
  }, [loadConnections]);

  const handleImportSshConfig = useCallback(async () => {
    setBackupMenuOpen(false);
    setActionError('');
    setActionMessage('');
    try {
      const result = await importConnectionsFromSshConfigFile();
      if (!result) return;
      await loadConnections();
      setActionMessage(
        `已从 SSH Config 导入 ${result.connections} 个连接。相对私钥路径需要手动绑定。`
      );
    } catch (err) {
      setActionError(`导入 SSH Config 失败：${getErrorMessage(err)}`);
    }
  }, [loadConnections]);

  const handleModalClose = useCallback(() => {
    setModalOpen(false);
    setEditing(null);
    setModalInitialValues({});
    setModalCredentialNotice('');
  }, []);

  return (
    <div className={styles.list}>
      {/* Header: Search Bar + Add Button */}
      <div className={styles.header}>
        <div className={styles.searchWrap} data-no-window-drag="true">
          <svg className={styles.searchIcon} viewBox="0 0 24 24">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            className={styles.searchInput}
            type="text"
            placeholder="主机IP或user@host:port"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <div className={styles.addBtnWrap} data-no-window-drag="true">
          <button className={styles.addBtn} title="新建远程连接" onClick={() => handleNew()}>
            <svg viewBox="0 0 24 24">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>
      </div>

      {/* Connection List */}
      {(loadError || actionError || actionMessage) && (
        <div className={actionError || loadError ? styles.inlineError : styles.inlineMessage}>
          <span>{actionError || loadError || actionMessage}</span>
          {loadError && (
            <button type="button" onClick={() => void loadConnections()}>
              重试
            </button>
          )}
        </div>
      )}
      <div
        className={styles.scrollContent}
        onContextMenu={(e) => {
          // Don't show context menu if right-clicking on a connection item or group header
          const target = e.target as HTMLElement;
          if (target.closest('[class*="item"]') || target.closest('[class*="groupHeader"]')) {
            return;
          }
          e.preventDefault();
          setContextMenu({ x: e.clientX, y: e.clientY });
        }}
      >
        {loading && connections.length === 0 ? (
          <div className={styles.empty}>
            <span className={styles.emptyText}>加载中…</span>
          </div>
        ) : groups.length === 0 ? (
          <div className={styles.empty}>
            <svg className={styles.emptyIcon} viewBox="0 0 24 24">
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
            </svg>
            <span className={styles.emptyText}>暂无连接</span>
            <span className={styles.emptyHint}>点击 + 按钮添加第一个连接</span>
          </div>
        ) : (
          visibleGroups.map((group) => (
            <ConnectionGroup
              key={group.groupId}
              groupId={group.groupId}
              name={group.groupName}
              count={group.connections.length}
              expanded={expandedGroups.has(group.groupId)}
              onToggle={() => toggleGroup(group.groupId)}
              onAddToGroup={
                group.groupId === UNGROUPED_ID ? undefined : () => handleNew(group.groupId)
              }
              onDelete={
                group.groupId === UNGROUPED_ID
                  ? undefined
                  : () =>
                      handleDeleteGroup(group.groupId, group.groupName, group.connections.length)
              }
              onRename={
                group.groupId === UNGROUPED_ID ? undefined : () => setEditingGroupId(group.groupId)
              }
              editing={editingGroupId === group.groupId}
              onRenameSubmit={(name) => handleRenameGroup(group.groupId, name)}
              onRenameCancel={() => setEditingGroupId(null)}
              dropActive={
                dropTarget?.groupId === group.groupId &&
                dropTarget.position === 'end' &&
                Boolean(dragState?.started)
              }
            >
              {group.connections.map((conn) => (
                <ConnectionItem
                  key={conn.connectionId}
                  connection={conn}
                  connecting={connectingId === conn.connectionId}
                  selected={selectedId === conn.connectionId}
                  onClick={() => handleClick(conn)}
                  onDoubleClick={() => handleDoubleClick(conn)}
                  onConnect={() => handleConnect(conn)}
                  onEdit={() => handleEdit(conn)}
                  onDelete={() => handleDelete(conn)}
                  onDisconnect={() => {
                    setActionError('');
                    setActionMessage('');
                    disconnectFromServer(conn.connectionId).catch((err: unknown) => {
                      setActionMessage('');
                      setActionError(`断开连接失败：${getErrorMessage(err)}`);
                    });
                  }}
                  onClone={() => handleClone(conn)}
                  dragging={
                    dragState?.connectionId === conn.connectionId && Boolean(dragState.started)
                  }
                  dropPosition={
                    dropTarget?.connectionId === conn.connectionId && dropTarget.position !== 'end'
                      ? dropTarget.position
                      : null
                  }
                  onDragPointerDown={(event) => {
                    setActionError('');
                    setActionMessage('');
                    const nextDragState = {
                      connectionId: conn.connectionId,
                      started: false,
                      startX: event.clientX,
                      startY: event.clientY,
                    };
                    dragStateRef.current = nextDragState;
                    setDragState(nextDragState);
                    setCurrentDropTarget(null);
                    selectConnection(conn.connectionId);
                  }}
                />
              ))}
            </ConnectionGroup>
          ))
        )}
      </div>

      {/* Footer: Backup & Restore */}
      <div className={styles.footer}>
        <div className={styles.backupWrap} ref={backupMenuRef}>
          <button className={styles.backupBtn} onClick={() => setBackupMenuOpen((v) => !v)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            备份与恢复
          </button>
          {backupMenuOpen && (
            <div className={styles.backupMenu}>
              <div className={styles.backupMenuHeader}>备份与恢复</div>
              <button className={styles.backupMenuItem} onClick={handleImportConnections}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                导入连接…
              </button>
              <button className={styles.backupMenuItem} onClick={handleExportConnections}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
                导出连接…
              </button>
              <div className={styles.menuSeparator} />
              <button className={styles.backupMenuItem} onClick={handleImportSshConfig}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="4" y1="6" x2="20" y2="6" />
                  <line x1="4" y1="12" x2="20" y2="12" />
                  <line x1="4" y1="18" x2="20" y2="18" />
                </svg>
                从本机 SSH 配置导入
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Right-click context menu */}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          className={styles.contextMenu}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            className={styles.contextMenuItem}
            onClick={() => {
              setContextMenu(null);
              void handleCreateGroup();
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2.5h6.5A2.5 2.5 0 0 1 21 10v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17z" />
            </svg>
            新建分组
          </button>
          <div className={styles.menuSeparator} />
          <button
            className={styles.contextMenuItem}
            onClick={() => {
              setContextMenu(null);
              handleNew();
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="5" y="4" width="14" height="16" rx="2" />
              <path d="M8 8h4M8 13h2" />
            </svg>
            新建远程连接
          </button>
        </div>
      )}

      {/* Modal */}
      <NewConnectionModal
        open={modalOpen}
        editing={editing}
        initialValues={modalInitialValues}
        credentialNotice={modalCredentialNotice}
        onClose={handleModalClose}
      />
    </div>
  );
}

export default ConnectionList;
