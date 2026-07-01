import { useCallback } from 'react';
import type { ServerConnection } from './connection-types';
import { getConnectionReadinessMessage, isConnectionReady } from './connection-types';
import ContextMenu from '../../shared/components/ContextMenu';
import type { ContextMenuItem } from '../../shared/components/ContextMenu';
import styles from './ConnectionItem.module.css';

interface ConnectionItemProps {
  connection: ServerConnection;
  connecting: boolean;
  selected: boolean;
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

/** 根据连接名称/主机判断图标颜色和类型 */
function getIconStyle(conn: ServerConnection): { color: string; icon: React.ReactNode } {
  const name = (conn.connectionName || '').toLowerCase();
  const host = (conn.host || '').toLowerCase();

  // 生产环境 → 红色云朵
  if (/prod|生产|production/.test(name)) {
    return {
      color: 'red',
      icon: (
        <svg viewBox="0 0 24 24">
          <path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z" />
        </svg>
      ),
    };
  }

  // 数据库 → 橙色
  if (/db|mysql|redis|数据库/.test(name) || /db|mysql|redis/.test(host)) {
    return {
      color: 'orange',
      icon: (
        <svg viewBox="0 0 24 24">
          <ellipse cx="12" cy="6" rx="7" ry="3" />
          <path d="M5 6v10c0 1.7 3.1 3 7 3s7-1.3 7-3V6" />
          <path d="M5 11c0 1.7 3.1 3 7 3s7-1.3 7-3" />
        </svg>
      ),
    };
  }

  // 构建/CI → 蓝色
  if (/build|ci|jenkins|构建/.test(name)) {
    return {
      color: 'blue',
      icon: (
        <svg viewBox="0 0 24 24">
          <rect x="4" y="5" width="16" height="11" rx="2" />
          <path d="M9 20h6M12 16v4" />
        </svg>
      ),
    };
  }

  // 测试环境 → 绿色显示器
  if (/test|测试/.test(name)) {
    return {
      color: 'green',
      icon: (
        <svg viewBox="0 0 24 24">
          <rect x="4" y="5" width="16" height="11" rx="2" />
          <path d="M9 20h6M12 16v4" />
        </svg>
      ),
    };
  }

  // 本地终端 → 紫色终端
  if (/本地|local|终端/.test(name)) {
    return {
      color: 'purple',
      icon: (
        <svg viewBox="0 0 24 24">
          <polyline points="4 17 10 11 4 5" />
          <line x1="12" y1="19" x2="20" y2="19" />
        </svg>
      ),
    };
  }

  // 博客 → 橙色地球
  if (/blog|博客/.test(name)) {
    return {
      color: 'orange',
      icon: (
        <svg viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
        </svg>
      ),
    };
  }

  // 默认 → 蓝色服务器
  return {
    color: 'blue',
    icon: (
      <svg viewBox="0 0 24 24">
        <rect x="5" y="4" width="14" height="16" rx="2" />
        <path d="M8 8h4M8 13h2" />
      </svg>
    ),
  };
}

function ConnectionItem({
  connection,
  connecting,
  selected,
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
  const isConnected = connection.status === 1;

  const { color, icon } = getIconStyle(connection);
  const address = `${connection.host}:${connection.port}`;
  const ready = isConnectionReady(connection);
  const readinessTitle = getConnectionReadinessMessage(connection);
  const lastErrorTitle = connection.lastError ? `最近连接失败：${connection.lastError}` : '';

  const handleCopyAddress = useCallback(() => {
    void navigator.clipboard.writeText(address);
  }, [address]);

  const menuItems: (ContextMenuItem | 'separator')[] = [
    isConnected
      ? {
          label: '断开连接',
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          ),
          onClick: onDisconnect,
        }
      : {
          label: ready ? '连接' : '补全凭据',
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
        <div className={`${styles.iconContainer} ${styles[color]}`}>{icon}</div>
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
        {!ready && !connection.lastError && (
          <span
            className={styles.readinessDot}
            title={readinessTitle}
            aria-label={readinessTitle}
          />
        )}
        {connection.lastError && !isConnected && (
          <span className={styles.errorDot} title={lastErrorTitle} aria-label={lastErrorTitle} />
        )}
        {isConnected && <span className={styles.onlineDot} aria-label="已连接" />}
      </div>
    </ContextMenu>
  );
}

export default ConnectionItem;
