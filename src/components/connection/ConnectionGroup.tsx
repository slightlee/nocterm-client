import type { ReactNode } from 'react';
import styles from './ConnectionGroup.module.css';

interface ConnectionGroupProps {
  name: string;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}

function ConnectionGroup({ name, count, expanded, onToggle, children }: ConnectionGroupProps) {
  return (
    <div className={styles.group}>
      <div className={styles.groupHeader} onClick={onToggle}>
        <svg
          className={`${styles.arrow} ${expanded ? styles.expanded : ''}`}
          viewBox="0 0 24 24"
          fill="currentColor"
        >
          <path d="M8 5v14l11-7z" />
        </svg>
        <span className={styles.groupName}>{name}</span>
        <span className={styles.count}>{count}</span>
      </div>
      {expanded && <div className={styles.children}>{children}</div>}
    </div>
  );
}

export default ConnectionGroup;
