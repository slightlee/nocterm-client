import { useCallback } from 'react';
import type { ServerConnection } from './connection-types';
import { getConnectionReadinessMessage, isConnectionReady } from './connection-types';
import { getConnectionIconOption } from './connection-icons';
import ContextMenu from '../../shared/components/ContextMenu';
import type { ContextMenuItem } from '../../shared/components/ContextMenu';
import styles from './ConnectionItem.module.css';

interface ConnectionItemProps {
  connection: ServerConnection;
  connecting: boolean;
  selected: boolean;
  connectLabel?: string;
  disconnectLabel?: string;
  connected?: boolean;
  lastError?: string | null;
  onClick: () => void;
  onDoubleClick: () => void;
  onConnect: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onDisconnect: () => void;
  onClone: () => void;
  dragging?: boolean;
  dropPosition?: 'before' | 'after' | null;
  onDragPointerDown?: (event: React.PointerEvent<HTMLDivElement>) => void;
}

function ConnectionItem({
  connection,
  connecting,
  selected,
  connectLabel = '连接',
  disconnectLabel = '断开连接',
  connected,
  lastError = connection.lastError,
  onClick,
  onDoubleClick,
  onConnect,
  onEdit,
  onDelete,
  onDisconnect,
  onClone,
  dragging = false,
  dropPosition = null,
  onDragPointerDown,
}: ConnectionItemProps) {
  const isConnected = connected ?? connection.status === 1;

  const iconOption = getConnectionIconOption(connection.icon);
  const address = `${connection.host}:${connection.port}`;
  const ready = isConnectionReady(connection);
  const readinessTitle = getConnectionReadinessMessage(connection);
  const lastErrorTitle = lastError ? `最近连接失败：${lastError}` : '';

  const handleCopyAddress = useCallback(() => {
    void navigator.clipboard.writeText(address);
  }, [address]);

  const menuItems: (ContextMenuItem | 'separator')[] = [
    isConnected
      ? {
          label: disconnectLabel,
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          ),
          onClick: onDisconnect,
        }
      : {
          label: ready ? connectLabel : '补全凭据',
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M5 12h14M12 5l7 7-7 7" />
            </svg>
          ),
          onClick: ready ? onConnect : onEdit,
        },
    'separator',
    {
      label: '编辑',
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
          <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
        </svg>
      ),
      onClick: onEdit,
    },
    {
      label: '复制地址',
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
      ),
      onClick: handleCopyAddress,
    },
    {
      label: '克隆',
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
      label: '删除',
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
        data-connection-id={connection.connectionId}
        className={`${styles.item} ${connecting ? styles.loading : ''} ${selected ? styles.selected : ''} ${dragging ? styles.dragging : ''} ${
          dropPosition === 'before'
            ? styles.dropBefore
            : dropPosition === 'after'
              ? styles.dropAfter
              : ''
        }`}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          onDragPointerDown?.(event);
        }}
        title={`${connection.connectionName}\n${connection.username}@${address}\n${lastErrorTitle || readinessTitle}`}
      >
        <div className={`${styles.iconContainer} ${styles[iconOption.color]}`}>
          {iconOption.icon}
        </div>
        <div className={styles.itemInfo}>
          <span className={styles.itemName}>{connection.connectionName}</span>
          {connecting ? (
            <span className={styles.itemHost}>连接中…</span>
          ) : (
            <span className={styles.endpoint}>
              <span className={styles.endpointUser}>{connection.username}</span>
              <span className={styles.endpointAt}>@</span>
              <span className={styles.endpointHost}>{connection.host}</span>
              <span className={styles.endpointPort}>{connection.port}</span>
            </span>
          )}
        </div>
        {!ready && !lastError && (
          <span
            className={styles.readinessDot}
            title={readinessTitle}
            aria-label={readinessTitle}
          />
        )}
        {lastError && !isConnected && (
          <span className={styles.errorDot} title={lastErrorTitle} aria-label={lastErrorTitle} />
        )}
        {isConnected && <span className={styles.onlineDot} aria-label="已连接" />}
      </div>
    </ContextMenu>
  );
}

export default ConnectionItem;
