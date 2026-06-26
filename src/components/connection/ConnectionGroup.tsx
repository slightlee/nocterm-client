import { type ReactNode, useState, useCallback, useRef, useEffect } from 'react';
import styles from './ConnectionGroup.module.css';

interface ConnectionGroupProps {
  name: string;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  onAddToGroup?: () => void;
  onRename?: () => void;
  onExport?: () => void;
  onDelete?: () => void;
  children: ReactNode;
}

function ConnectionGroup({
  name,
  count,
  expanded,
  onToggle,
  onAddToGroup,
  onRename,
  onExport,
  onDelete,
  children,
}: ConnectionGroupProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const handleMoreClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setMenuOpen((v) => !v);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [menuOpen]);

  return (
    <div className={styles.group}>
      <div className={styles.groupHeader} onClick={onToggle}>
        <span className={`${styles.arrow} ${expanded ? styles.expanded : ''}`}>
          <svg viewBox="0 0 24 24">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
        <span className={styles.groupName}>{name}</span>
        <span className={styles.count}>{count}</span>
        <button className={styles.moreBtn} onClick={handleMoreClick} title="分组操作">
          <svg viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="1.5" />
            <circle cx="19" cy="12" r="1.5" />
            <circle cx="5" cy="12" r="1.5" />
          </svg>
        </button>
      </div>

      {/* More menu */}
      {menuOpen && (
        <div ref={menuRef} className={styles.menu}>
          {onAddToGroup && (
            <button
              className={styles.menuItem}
              onClick={() => {
                onAddToGroup();
                setMenuOpen(false);
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              新建到此分组
            </button>
          )}
          {onRename && (
            <button
              className={styles.menuItem}
              onClick={() => {
                onRename();
                setMenuOpen(false);
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
              </svg>
              重命名分组
            </button>
          )}
          {onExport && (
            <button
              className={styles.menuItem}
              onClick={() => {
                onExport();
                setMenuOpen(false);
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              导出当前分组
            </button>
          )}
          {onDelete && (
            <>
              <div className={styles.menuSeparator} />
              <button
                className={`${styles.menuItem} ${styles.danger}`}
                onClick={() => {
                  onDelete();
                  setMenuOpen(false);
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                </svg>
                删除分组
              </button>
            </>
          )}
        </div>
      )}

      {expanded && <div className={styles.children}>{children}</div>}
    </div>
  );
}

export default ConnectionGroup;
