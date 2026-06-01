import { useEffect, useMemo, useCallback, useState } from 'react';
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

  useEffect(() => {
    loadConnections();
  }, [loadConnections]);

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

  return (
    <div className={styles.list}>
      {/* Header */}
      <div className={styles.header}>
        <span className={styles.title}>Connections</span>
        <div className={styles.actions}>
          <button className={styles.action} title="New Connection" onClick={handleNew}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
        </div>
      </div>

      {/* Search */}
      <div className={styles.search}>
        <input
          className={styles.searchInput}
          type="text"
          placeholder="Search connections…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>

      {/* List */}
      <div className={styles.scrollContent}>
        {loading && connections.length === 0 ? (
          <div className={styles.empty}>
            <span className={styles.emptyText}>Loading…</span>
          </div>
        ) : groups.size === 0 ? (
          <div className={styles.empty}>
            <svg
              className={styles.emptyIcon}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
            </svg>
            <span className={styles.emptyText}>No connections</span>
            <span className={styles.emptyHint}>Click + to add one</span>
          </div>
        ) : (
          Array.from(groups.entries()).map(([groupName, conns]) => (
            <ConnectionGroup
              key={groupName}
              name={groupName}
              count={conns.length}
              expanded={expandedGroups.has(groupName)}
              onToggle={() => toggleGroup(groupName)}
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

      {/* Footer */}
      <div className={styles.footer}>
        <button className={styles.footerBtn} onClick={handleNew}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          New
        </button>
        <button className={styles.footerBtn}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
          </svg>
          Import
        </button>
      </div>

      {/* Modal */}
      <NewConnectionModal open={modalOpen} editing={editing} onClose={handleModalClose} />
    </div>
  );
}

export default ConnectionList;
