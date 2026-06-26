import { useEffect, useMemo, useCallback, useState, useRef } from 'react';
import { useConnectionStore } from './connection-store';
import type { ServerConnection } from './connection-types';
import ConnectionGroup from './ConnectionGroup';
import ConnectionItem from './ConnectionItem';
import NewConnectionModal from './NewConnectionModal';
import styles from './ConnectionList.module.css';

/** 按 groupName 分组 */
function groupConnections(connections: ServerConnection[]): Map<string, ServerConnection[]> {
  const groups = new Map<string, ServerConnection[]>();
  for (const conn of connections) {
    const group = conn.groupName || 'Default';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(conn);
  }
  return groups;
}

function ConnectionList() {
  const {
    connections,
    loading,
    connectingId,
    selectedId,
    searchQuery,
    expandedGroups,
    setSearchQuery,
    toggleGroup,
    loadConnections,
    selectConnection,
    connectToServer,
    disconnectFromServer,
    removeConnection,
    addConnection,
  } = useConnectionStore();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ServerConnection | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const [backupMenuOpen, setBackupMenuOpen] = useState(false);
  const backupMenuRef = useRef<HTMLDivElement>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadConnections();
  }, [loadConnections]);

  // Close add menu on outside click
  useEffect(() => {
    if (!addMenuOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [addMenuOpen]);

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

  const groups = useMemo(() => groupConnections(filtered), [filtered]);

  const handleClick = useCallback(
    (conn: ServerConnection) => {
      selectConnection(conn.connectionId);
    },
    [selectConnection]
  );

  const handleDoubleClick = useCallback(
    (conn: ServerConnection) => {
      selectConnection(conn.connectionId);
      if (conn.status !== 1) {
        connectToServer(conn.connectionId);
      }
    },
    [selectConnection, connectToServer]
  );

  const handleNew = useCallback(() => {
    setEditing(null);
    setModalOpen(true);
  }, []);

  const handleEdit = useCallback((conn: ServerConnection) => {
    setEditing(conn);
    setModalOpen(true);
  }, []);

  const handleDelete = useCallback(
    async (conn: ServerConnection) => {
      if (conn.status === 1) {
        await disconnectFromServer(conn.connectionId);
      }
      await removeConnection(conn.connectionId);
    },
    [disconnectFromServer, removeConnection]
  );

  const handleClone = useCallback(
    async (conn: ServerConnection) => {
      await addConnection({
        connectionName: `${conn.connectionName} (copy)`,
        host: conn.host,
        port: conn.port,
        username: conn.username,
        authType: conn.authType,
        password: '',
        groupName: conn.groupName || 'Default',
        remark: conn.remark || '',
      });
    },
    [addConnection]
  );

  const handleModalClose = useCallback(() => {
    setModalOpen(false);
    setEditing(null);
  }, []);

  const handleLocalTerminal = useCallback(() => {
    // TODO: 打开本地终端会话
    console.log('Open local terminal');
  }, []);

  return (
    <div className={styles.list}>
      {/* Header: Search Bar + Add Button */}
      <div className={styles.header}>
        <div className={styles.searchWrap}>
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
          <span className={styles.shortcutHint}>⌘ K</span>
        </div>
        <div className={styles.addBtnWrap} ref={addMenuRef}>
          <button className={styles.addBtn} title="新建" onClick={() => setAddMenuOpen((v) => !v)}>
            <svg viewBox="0 0 24 24">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
          {addMenuOpen && (
            <div className={styles.addMenu}>
              <button
                className={styles.addMenuItem}
                onClick={() => {
                  setAddMenuOpen(false);
                  handleNew();
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="5" y="4" width="14" height="16" rx="2" />
                  <path d="M8 8h4M8 13h2" />
                </svg>
                新建远程连接
              </button>
              <button
                className={styles.addMenuItem}
                onClick={() => {
                  setAddMenuOpen(false);
                  // TODO: 新建分组
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2.5h6.5A2.5 2.5 0 0 1 21 10v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17z" />
                </svg>
                新建分组
              </button>
              <div className={styles.menuSeparator} />
              <button
                className={styles.addMenuItem}
                onClick={() => {
                  setAddMenuOpen(false);
                  handleLocalTerminal();
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="4 17 10 11 4 5" />
                  <line x1="12" y1="19" x2="20" y2="19" />
                </svg>
                打开本地终端
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Connection List */}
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
        ) : groups.size === 0 ? (
          <div className={styles.empty}>
            <svg className={styles.emptyIcon} viewBox="0 0 24 24">
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
            </svg>
            <span className={styles.emptyText}>暂无连接</span>
            <span className={styles.emptyHint}>点击 + 按钮添加第一个连接</span>
          </div>
        ) : (
          Array.from(groups.entries()).map(([groupName, conns]) => (
            <ConnectionGroup
              key={groupName}
              name={groupName}
              count={conns.length}
              expanded={expandedGroups.has(groupName)}
              onToggle={() => toggleGroup(groupName)}
              onAddToGroup={handleNew}
              onRename={() => console.log('Rename group:', groupName)}
              onExport={() => console.log('Export group:', groupName)}
              onDelete={() => console.log('Delete group:', groupName)}
            >
              {conns.map((conn) => (
                <ConnectionItem
                  key={conn.connectionId}
                  connection={conn}
                  connecting={connectingId === conn.connectionId}
                  selected={selectedId === conn.connectionId}
                  onClick={() => handleClick(conn)}
                  onDoubleClick={() => handleDoubleClick(conn)}
                  onEdit={() => handleEdit(conn)}
                  onDelete={() => handleDelete(conn)}
                  onDisconnect={() => disconnectFromServer(conn.connectionId)}
                  onClone={() => handleClone(conn)}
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
              <button
                className={styles.backupMenuItem}
                onClick={() => {
                  setBackupMenuOpen(false);
                  // TODO: 导入连接
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                导入连接…
              </button>
              <button
                className={styles.backupMenuItem}
                onClick={() => {
                  setBackupMenuOpen(false);
                  // TODO: 导出连接
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
                导出连接…
              </button>
              <div className={styles.menuSeparator} />
              <button
                className={styles.backupMenuItem}
                onClick={() => {
                  setBackupMenuOpen(false);
                  // TODO: 从本机 SSH 配置导入
                }}
              >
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
        >
          <button
            className={styles.contextMenuItem}
            onClick={() => {
              setContextMenu(null);
              handleNew();
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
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
      <NewConnectionModal open={modalOpen} editing={editing} onClose={handleModalClose} />
    </div>
  );
}

export default ConnectionList;
