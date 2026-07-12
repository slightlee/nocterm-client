import { type ReactNode, useState, useCallback, useRef, useEffect } from 'react';
import styles from './ConnectionGroup.module.css';

interface ConnectionGroupProps {
  groupId: string;
  name: string;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  onAddToGroup?: () => void;
  onRename?: () => void;
  editing?: boolean;
  onRenameSubmit?: (name: string) => Promise<void> | void;
  onRenameCancel?: () => void;
  onExport?: () => void;
  onDelete?: () => void;
  dropActive?: boolean;
  children: ReactNode;
}

function ConnectionGroup({
  groupId,
  name,
  count,
  expanded,
  onToggle,
  onAddToGroup,
  onRename,
  editing = false,
  onRenameSubmit,
  onRenameCancel,
  onExport,
  onDelete,
  dropActive = false,
  children,
}: ConnectionGroupProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [draftName, setDraftName] = useState(name);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const committingRef = useRef(false);
  const hasMenuActions = Boolean(onAddToGroup || onRename || onExport || onDelete);

  const handleMoreClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!hasMenuActions) return;
      setMenuOpen((v) => !v);
    },
    [hasMenuActions]
  );

  const handleHeaderContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (!hasMenuActions) return;
      e.preventDefault();
      e.stopPropagation();
      setMenuOpen(true);
    },
    [hasMenuActions]
  );

  const commitRename = useCallback(async () => {
    if (committingRef.current) return;

    const nextName = draftName.trim();
    if (!nextName || nextName === name) {
      onRenameCancel?.();
      return;
    }

    committingRef.current = true;
    try {
      await onRenameSubmit?.(nextName);
    } finally {
      committingRef.current = false;
    }
  }, [draftName, name, onRenameCancel, onRenameSubmit]);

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

  useEffect(() => {
    setDraftName(name);
  }, [name]);

  useEffect(() => {
    if (!editing) return;
    const input = inputRef.current;
    input?.focus();
    input?.select();
  }, [editing]);

  return (
    <div
      data-connection-group-id={groupId}
      className={`${styles.group} ${dropActive ? styles.dropActive : ''}`}
    >
      <div
        className={styles.groupHeader}
        onClick={editing ? undefined : onToggle}
        onContextMenu={handleHeaderContextMenu}
      >
        <span className={`${styles.arrow} ${expanded ? styles.expanded : ''}`}>
          <svg viewBox="0 0 24 24">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
        {editing ? (
          <input
            ref={inputRef}
            className={styles.groupNameInput}
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onBlur={() => {
              void commitRename();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void commitRename();
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setDraftName(name);
                onRenameCancel?.();
              }
            }}
          />
        ) : (
          <span className={styles.groupName}>{name}</span>
        )}
        <span className={styles.count}>{count}</span>
        {hasMenuActions && (
          <button className={styles.moreBtn} onClick={handleMoreClick} title="分组操作">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="5" cy="12" r="2" />
              <circle cx="12" cy="12" r="2" />
              <circle cx="19" cy="12" r="2" />
            </svg>
          </button>
        )}
      </div>

      {/* More menu */}
      {menuOpen && hasMenuActions && (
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
