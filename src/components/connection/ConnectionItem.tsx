import { useState, useCallback } from 'react';
import type { ServerConnection } from './connection-types';
import ContextMenu from '../../shared/components/ContextMenu';
import type { ContextMenuItem } from '../../shared/components/ContextMenu';
import styles from './ConnectionItem.module.css';

interface ConnectionItemProps {
  connection: ServerConnection;
  connecting: boolean;
  selected: boolean;
  onClick: () => void;
  onDoubleClick: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onDisconnect: () => void;
  onClone: () => void;
}

function ConnectionItem({
  connection,
  connecting,
  selected,
  onClick,
  onDoubleClick,
  onEdit,
  onDelete,
  onDisconnect,
  onClone,
}: ConnectionItemProps) {
  const isConnected = connection.status === 1;
  const [toast, setToast] = useState('');

  const statusClass = connecting ? styles.connecting : isConnected ? styles.connected : '';

  const handleCopyAddress = useCallback(() => {
    const address = `${connection.host}:${connection.port}`;
    navigator.clipboard.writeText(address);
    setToast(`Copied: ${address}`);
    setTimeout(() => setToast(''), 2000);
  }, [connection.host, connection.port]);

  const menuItems: (ContextMenuItem | 'separator')[] = [
    isConnected
      ? {
          label: 'Disconnect',
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          ),
          onClick: onDisconnect,
        }
      : {
          label: 'Connect',
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M5 12h14M12 5l7 7-7 7" />
            </svg>
          ),
          onClick,
        },
    'separator',
    {
      label: 'Edit',
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
          <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
        </svg>
      ),
      onClick: onEdit,
    },
    {
      label: 'Copy Address',
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
      ),
      onClick: handleCopyAddress,
    },
    {
      label: 'Clone',
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
      ),
      onClick: onClone,
    },
    'separator',
    {
      label: 'Delete',
      danger: true,
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <polyline points="3 6 5 6 21 6" />
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
        </svg>
      ),
      onClick: onDelete,
    },
  ];

  return (
    <ContextMenu items={menuItems}>
      <div
        className={`${styles.item} ${connecting ? styles.loading : ''} ${selected ? styles.selected : ''}`}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
      >
        <div className={`${styles.statusDot} ${statusClass}`} />
        <div className={styles.itemInfo}>
          <span className={styles.itemName}>{connection.connectionName}</span>
          <span className={styles.itemHost}>
            {connecting
              ? 'Connecting…'
              : `${connection.username}@${connection.host}:${connection.port}`}
          </span>
        </div>
        {toast && <span className={styles.toast}>{toast}</span>}
      </div>
    </ContextMenu>
  );
}

export default ConnectionItem;
