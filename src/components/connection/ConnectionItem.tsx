import type { ServerConnection } from './connection-types';
import styles from './ConnectionItem.module.css';

interface ConnectionItemProps {
  connection: ServerConnection;
  connecting: boolean;
  onClick: () => void;
}

function ConnectionItem({ connection, connecting, onClick }: ConnectionItemProps) {
  const statusClass = connecting
    ? styles.connecting
    : connection.status === 1
      ? styles.connected
      : '';

  return (
    <div className={`${styles.item} ${connecting ? styles.loading : ''}`} onClick={onClick}>
      <div className={`${styles.statusDot} ${statusClass}`} />
      <div className={styles.itemInfo}>
        <span className={styles.itemName}>{connection.connectionName}</span>
        <span className={styles.itemHost}>
          {connecting
            ? 'Connecting…'
            : `${connection.username}@${connection.host}:${connection.port}`}
        </span>
      </div>
    </div>
  );
}

export default ConnectionItem;
