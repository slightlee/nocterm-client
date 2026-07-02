import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import {
  createLocalDir,
  createRemoteDir,
  deleteLocalPath,
  deleteRemotePath,
  isLocalFileApiAvailable,
  downloadRemoteToLocal,
  listLocalDir,
  listRemoteDir,
  localPathExists,
  onFileTransferProgress,
  remotePathExists,
  renameLocalPath,
  renameRemotePath,
  uploadLocalToRemote,
  type LocalDirectoryListing,
  type LocalFileEntry,
  type RemoteDirectoryListing,
  type RemoteFileEntry,
} from '../components/sftp/local-file-api';
import { getSftpErrorMessage } from '../components/sftp/sftp-error';
import { useSftpStore } from '../components/sftp/sftp-store';
import { useAppStore } from '../shared/store/useAppStore';
import ContextMenu from '../shared/components/ContextMenu';
import type { ContextMenuItem } from '../shared/components/ContextMenu';
import styles from './SFTPView.module.css';

type FileKind = 'parent' | 'folder' | 'archive' | 'env' | 'code' | 'log' | 'file';

interface FileRow {
  name: string;
  kind: FileKind;
  size: string;
  sizeBytes: number | null;
  modified: string;
  modifiedAt: number | null;
  path?: string;
  isDir?: boolean;
}

type SortKey = 'name' | 'size' | 'modified';
type SortDirection = 'asc' | 'desc';

type SortState = {
  key: SortKey;
  direction: SortDirection;
};

type RenameEditState = {
  scope: 'local' | 'remote';
  row: FileRow;
  value: string;
};

type CreateEditState = {
  scope: 'local' | 'remote';
  value: string;
};

type PathEditState = {
  scope: 'local' | 'remote';
  value: string;
};

type ToastState = {
  id: number;
  tone: 'error' | 'info' | 'success';
  message: string;
};

type ConfirmState = {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  resolve: (confirmed: boolean) => void;
};

function getFileKind(entry: LocalFileEntry | RemoteFileEntry): FileKind {
  if (entry.isDir) return 'folder';
  if (/\.(tar|gz|zip|rar|7z)$/i.test(entry.name)) return 'archive';
  if (entry.name === '.env' || /\.env$/i.test(entry.name)) return 'env';
  if (/\.(sh|ts|tsx|js|jsx|json|rs|py|go|java)$/i.test(entry.name)) return 'code';
  if (/\.log$/i.test(entry.name)) return 'log';
  return 'file';
}

function isNoctermTransferTempName(name: string): boolean {
  return /^\..+\.nocterm-(upload|download)-\d+-\d+\.(part|partial)$/.test(name);
}

function formatSize(size: number | null): string {
  if (size == null) return '-';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10 * 1024 ? 1 : 0)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${(size / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function summarizeSelection(rows: FileRow[], selectedNames: Set<string>) {
  const selectedRows = rows.filter((row) => selectedNames.has(row.name));
  if (selectedRows.length === 0) return { count: 0, totalSize: null };
  const fileSizes = selectedRows
    .map((row) => row.sizeBytes)
    .filter((size): size is number => typeof size === 'number');
  const totalSize = fileSizes.length > 0 ? fileSizes.reduce((sum, size) => sum + size, 0) : null;
  return { count: selectedRows.length, totalSize };
}

function formatModified(seconds: number | null): string {
  if (!seconds) return '-';
  const date = new Date(seconds * 1000);
  const pad = (value: number) => value.toString().padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function toLocalRows(listing: LocalDirectoryListing | null): FileRow[] {
  if (!listing) return [];
  return listing.entries
    .filter((entry) => !isNoctermTransferTempName(entry.name))
    .map((entry) => ({
      name: entry.name,
      kind: getFileKind(entry),
      size: formatSize(entry.size),
      sizeBytes: entry.size,
      modified: formatModified(entry.modifiedAt),
      modifiedAt: entry.modifiedAt,
      path: entry.path,
      isDir: entry.isDir,
    }));
}

function toRemoteRows(listing: RemoteDirectoryListing | null): FileRow[] {
  if (!listing) return [];
  return listing.entries
    .filter((entry) => !isNoctermTransferTempName(entry.name))
    .map((entry) => ({
      name: entry.name,
      kind: getFileKind(entry),
      size: formatSize(entry.size),
      sizeBytes: entry.size,
      modified: formatModified(entry.modifiedAt),
      modifiedAt: entry.modifiedAt,
      path: `${listing.path.replace(/\/$/, '')}/${entry.name}`,
      isDir: entry.isDir,
    }));
}

function sortRows(rows: FileRow[], sort: SortState): FileRow[] {
  const direction = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const directoryOrder = Number(Boolean(b.isDir)) - Number(Boolean(a.isDir));
    if (directoryOrder !== 0) return directoryOrder;

    if (sort.key === 'size') {
      const left = a.sizeBytes ?? -1;
      const right = b.sizeBytes ?? -1;
      if (left !== right) return (left - right) * direction;
    }

    if (sort.key === 'modified') {
      const left = a.modifiedAt ?? 0;
      const right = b.modifiedAt ?? 0;
      if (left !== right) return (left - right) * direction;
    }

    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) * direction;
  });
}

function nextSortState(current: SortState, key: SortKey): SortState {
  if (current.key !== key) return { key, direction: key === 'name' ? 'asc' : 'desc' };
  return { key, direction: current.direction === 'asc' ? 'desc' : 'asc' };
}

function selectRange(rows: FileRow[], fromName: string | null, toName: string): Set<string> | null {
  if (!fromName) return null;
  const fromIndex = rows.findIndex((row) => row.name === fromName);
  const toIndex = rows.findIndex((row) => row.name === toName);
  if (fromIndex < 0 || toIndex < 0) return null;
  const [start, end] = fromIndex < toIndex ? [fromIndex, toIndex] : [toIndex, fromIndex];
  return new Set(rows.slice(start, end + 1).map((row) => row.name));
}

function joinPath(parent: string, name: string): string {
  if (parent === '/') return `/${name}`;
  return `${parent.replace(/\/$/, '')}/${name}`;
}

function validateNameInput(value: string | null): { name: string | null; error?: string } {
  const name = value?.trim();
  if (!name) return { name: null };
  if (name.includes('/') || name.includes('\\')) {
    return { name: null, error: '名称不能包含路径分隔符' };
  }
  return { name };
}

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function FileIcon({ kind }: { kind: FileKind }) {
  const iconClassName = `${styles.fileIcon} ${styles[`fileIcon-${kind}`]}`;

  if (kind === 'parent') {
    return (
      <svg className={iconClassName} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 12h14" />
        <path d="M10 6l-6 6 6 6" />
      </svg>
    );
  }

  if (kind === 'folder') {
    return (
      <svg className={iconClassName} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h4.2l2 2.4H18a2.5 2.5 0 0 1 2.5 2.5v6.6A2.5 2.5 0 0 1 18 19H6a2.5 2.5 0 0 1-2.5-2.5z" />
      </svg>
    );
  }

  return (
    <svg className={iconClassName} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
      {kind === 'code' && <path d="M9.5 13.5 8 15l1.5 1.5M14.5 13.5 16 15l-1.5 1.5" />}
      {kind === 'archive' && <path d="M11 7h2M11 10h2M11 13h2M10 16h4" />}
      {kind === 'env' && <path d="M8.5 15.5h7M8.5 12h7" />}
      {kind === 'log' && <path d="M8.5 12h7M8.5 15h5M8.5 18h6" />}
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M21 12a9 9 0 0 1-15.5 6.2" />
      <path d="M3 12A9 9 0 0 1 18.5 5.8" />
      <path d="M18.5 2.5v3.3h-3.3" />
      <path d="M5.5 21.5v-3.3h3.3" />
    </svg>
  );
}

function MenuIcon({
  name,
}: {
  name: 'upload' | 'download' | 'copy' | 'enter' | 'delete' | 'rename' | 'folder';
}) {
  const icons = {
    upload: (
      <>
        <path d="M12 19V5" />
        <path d="M7 10l5-5 5 5" />
        <path d="M5 19h14" />
      </>
    ),
    download: (
      <>
        <path d="M12 5v14" />
        <path d="M7 14l5 5 5-5" />
        <path d="M5 5h14" />
      </>
    ),
    copy: (
      <>
        <rect x="9" y="9" width="11" height="11" rx="2" />
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
      </>
    ),
    enter: (
      <>
        <path d="M5 12h14" />
        <path d="m13 6 6 6-6 6" />
      </>
    ),
    delete: (
      <>
        <path d="M3 6h18" />
        <path d="M8 6V4h8v2" />
        <path d="M19 6l-1 14H6L5 6" />
      </>
    ),
    rename: (
      <>
        <path d="M4 20h16" />
        <path d="M14.5 4.5 19.5 9.5 10 19H5v-5z" />
      </>
    ),
    folder: (
      <>
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        <path d="M12 11v5" />
        <path d="M9.5 13.5h5" />
      </>
    ),
  };

  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {icons[name]}
    </svg>
  );
}

function copyText(value: string | undefined) {
  if (!value) return;
  void navigator.clipboard.writeText(value);
}

function SortableTableHeader({
  sort,
  onSort,
}: {
  sort: SortState;
  onSort: (key: SortKey) => void;
}) {
  const sortMark = (key: SortKey) =>
    sort.key === key ? (sort.direction === 'asc' ? '↑' : '↓') : '';

  return (
    <div className={styles.tableHeader}>
      <button type="button" className={styles.headerButton} onClick={() => onSort('name')}>
        名称 <span>{sortMark('name')}</span>
      </button>
      <button
        type="button"
        className={`${styles.headerButton} ${styles.alignRight}`}
        onClick={() => onSort('size')}
      >
        大小 <span>{sortMark('size')}</span>
      </button>
      <button
        type="button"
        className={`${styles.headerButton} ${styles.alignRight}`}
        onClick={() => onSort('modified')}
      >
        修改时间 <span>{sortMark('modified')}</span>
      </button>
    </div>
  );
}

function PaneNotice({
  tone,
  title,
  message,
}: {
  tone: 'error' | 'info';
  title: string;
  message: string;
}) {
  return (
    <div className={`${styles.paneNotice} ${styles[`paneNotice-${tone}`]}`}>
      <span className={styles.noticeIcon} aria-hidden="true">
        {tone === 'error' ? '!' : 'i'}
      </span>
      <div className={styles.noticeContent}>
        <strong>{title}</strong>
        <p>{message}</p>
      </div>
    </div>
  );
}

function LocalFilePane({
  path,
  parent,
  rows,
  loading,
  error,
  selectedNames,
  sort,
  createEdit,
  renameEdit,
  pathEdit,
  onSelect,
  onSelectAll,
  onClearSelection,
  onOpenDir,
  onOpenParent,
  onRefresh,
  onSort,
  onUpload,
  onCreateDir,
  onRename,
  onDelete,
  onCreateValueChange,
  onCreateCommit,
  onCreateCancel,
  onRenameValueChange,
  onRenameCommit,
  onRenameCancel,
  onPathEditStart,
  onPathEditValueChange,
  onPathEditCommit,
  onPathEditCancel,
}: {
  path: string;
  parent: string | null;
  rows: FileRow[];
  loading: boolean;
  error: string;
  selectedNames: Set<string>;
  sort: SortState;
  createEdit: CreateEditState | null;
  renameEdit: RenameEditState | null;
  pathEdit: PathEditState | null;
  onSelect: (name: string, additive: boolean, range: boolean) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onOpenDir: (path: string) => void;
  onOpenParent: () => void;
  onRefresh: () => void;
  onSort: (key: SortKey) => void;
  onUpload: (rows: FileRow[]) => void;
  onCreateDir: () => void;
  onRename: (row: FileRow) => void;
  onDelete: (rows: FileRow[]) => void;
  onCreateValueChange: (value: string) => void;
  onCreateCommit: () => void;
  onCreateCancel: () => void;
  onRenameValueChange: (value: string) => void;
  onRenameCommit: () => void;
  onRenameCancel: () => void;
  onPathEditStart: () => void;
  onPathEditValueChange: (value: string) => void;
  onPathEditCommit: () => void;
  onPathEditCancel: () => void;
}) {
  const selectedRows = rows.filter((row) => selectedNames.has(row.name));
  const actionRowsFor = (row: FileRow) =>
    selectedNames.has(row.name) && selectedRows.length > 0 ? selectedRows : [row];

  return (
    <section className={styles.filePane}>
      <div className={styles.paneTop}>
        <span className={styles.paneTitle}>本地</span>
        {pathEdit?.scope === 'local' ? (
          <input
            autoFocus
            className={styles.pathInput}
            value={pathEdit.value}
            onChange={(event) => onPathEditValueChange(event.target.value)}
            onBlur={onPathEditCommit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onPathEditCommit();
              if (event.key === 'Escape') onPathEditCancel();
            }}
          />
        ) : (
          <button type="button" className={styles.pathBox} title={path} onClick={onPathEditStart}>
            {path}
          </button>
        )}
        <button
          type="button"
          className={styles.paneAction}
          title="刷新本地目录"
          disabled={loading}
          onClick={onRefresh}
        >
          <RefreshIcon />
        </button>
      </div>

      <SortableTableHeader sort={sort} onSort={onSort} />

      <ContextMenu
        items={[
          {
            label: '新建文件夹',
            icon: <MenuIcon name="folder" />,
            onClick: onCreateDir,
          },
          {
            label: '刷新',
            onClick: onRefresh,
          },
        ]}
      >
        <div
          className={styles.fileRows}
          tabIndex={0}
          onClick={(event: MouseEvent<HTMLDivElement>) => {
            if (event.target === event.currentTarget) onClearSelection();
          }}
          onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
              event.preventDefault();
              onSelectAll();
            }
          }}
        >
          {loading ? (
            <div className={styles.paneMessage}>加载本地目录中…</div>
          ) : error ? (
            <PaneNotice tone="error" title="本地目录加载失败" message={error} />
          ) : rows.length === 0 && !parent ? (
            <div className={styles.paneMessage}>目录为空</div>
          ) : (
            <>
              {parent && (
                <button
                  type="button"
                  className={styles.fileRow}
                  onClick={onOpenParent}
                  title="返回上级目录"
                >
                  <span className={styles.nameCell}>
                    <FileIcon kind="parent" />
                    <span className={`${styles.fileName} ${styles.directoryName}`}>..</span>
                  </span>
                  <span className={styles.sizeCell}>-</span>
                  <span className={styles.timeCell}>上级</span>
                </button>
              )}
              {createEdit?.scope === 'local' && (
                <div className={styles.fileRow}>
                  <span className={styles.nameCell}>
                    <FileIcon kind="folder" />
                    <input
                      autoFocus
                      className={styles.renameInput}
                      value={createEdit.value}
                      placeholder="新建文件夹"
                      onChange={(event) => onCreateValueChange(event.target.value)}
                      onBlur={onCreateCommit}
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') onCreateCommit();
                        if (event.key === 'Escape') onCreateCancel();
                      }}
                    />
                  </span>
                  <span className={styles.sizeCell}>-</span>
                  <span className={styles.timeCell}>新建</span>
                </div>
              )}
              {rows.map((row) => (
                <ContextMenu
                  key={row.path || row.name}
                  items={[
                    {
                      label:
                        selectedNames.has(row.name) && selectedRows.length > 1
                          ? `上传选中 ${selectedRows.length} 项`
                          : '上传到远程',
                      icon: <MenuIcon name="upload" />,
                      onClick: () => onUpload(actionRowsFor(row)),
                    },
                    {
                      label: '新建文件夹',
                      icon: <MenuIcon name="folder" />,
                      onClick: onCreateDir,
                    },
                    {
                      label: '重命名',
                      icon: <MenuIcon name="rename" />,
                      disabled: actionRowsFor(row).length !== 1,
                      onClick: () => onRename(row),
                    },
                    {
                      label: '复制路径',
                      icon: <MenuIcon name="copy" />,
                      onClick: () => copyText(row.path),
                    },
                    'separator',
                    {
                      label:
                        selectedNames.has(row.name) && selectedRows.length > 1
                          ? `删除选中 ${selectedRows.length} 项`
                          : '删除',
                      icon: <MenuIcon name="delete" />,
                      danger: true,
                      onClick: () => onDelete(actionRowsFor(row)),
                    },
                  ]}
                >
                  <button
                    type="button"
                    className={`${styles.fileRow} ${selectedNames.has(row.name) ? styles.selected : ''}`}
                    onClick={(event: MouseEvent<HTMLButtonElement>) =>
                      onSelect(row.name, event.metaKey || event.ctrlKey, event.shiftKey)
                    }
                    onContextMenu={() => {
                      if (!selectedNames.has(row.name)) onSelect(row.name, false, false);
                    }}
                    onDoubleClick={() => {
                      if (row.isDir && row.path) onOpenDir(row.path);
                    }}
                    title={row.isDir ? '双击进入目录' : row.name}
                  >
                    <span className={styles.nameCell}>
                      <FileIcon kind={row.kind} />
                      {renameEdit?.scope === 'local' && renameEdit.row.path === row.path ? (
                        <input
                          autoFocus
                          className={styles.renameInput}
                          value={renameEdit.value}
                          onChange={(event) => onRenameValueChange(event.target.value)}
                          onBlur={onRenameCommit}
                          onClick={(event) => event.stopPropagation()}
                          onDoubleClick={(event) => event.stopPropagation()}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') onRenameCommit();
                            if (event.key === 'Escape') onRenameCancel();
                          }}
                        />
                      ) : (
                        <span
                          className={`${styles.fileName} ${
                            row.isDir ? styles.directoryName : styles[`fileName-${row.kind}`]
                          }`}
                        >
                          {row.name}
                        </span>
                      )}
                    </span>
                    <span className={styles.sizeCell}>{row.size}</span>
                    <span className={styles.timeCell}>{row.modified}</span>
                  </button>
                </ContextMenu>
              ))}
            </>
          )}
        </div>
      </ContextMenu>
    </section>
  );
}

function RemoteFilePane({
  path,
  parent,
  rows,
  loading,
  error,
  selectedNames,
  sort,
  createEdit,
  renameEdit,
  pathEdit,
  onSelect,
  onSelectAll,
  onClearSelection,
  onOpenDir,
  onOpenParent,
  onRefresh,
  onSort,
  onDownload,
  onCreateDir,
  onRename,
  onDelete,
  onCreateValueChange,
  onCreateCommit,
  onCreateCancel,
  onRenameValueChange,
  onRenameCommit,
  onRenameCancel,
  onPathEditStart,
  onPathEditValueChange,
  onPathEditCommit,
  onPathEditCancel,
}: {
  path: string;
  parent: string | null;
  rows: FileRow[];
  loading: boolean;
  error: string;
  selectedNames: Set<string>;
  sort: SortState;
  createEdit: CreateEditState | null;
  renameEdit: RenameEditState | null;
  pathEdit: PathEditState | null;
  onSelect: (name: string, additive: boolean, range: boolean) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onOpenDir: (path: string) => void;
  onOpenParent: () => void;
  onRefresh: () => void;
  onSort: (key: SortKey) => void;
  onDownload: (rows: FileRow[]) => void;
  onCreateDir: () => void;
  onRename: (row: FileRow) => void;
  onDelete: (rows: FileRow[]) => void;
  onCreateValueChange: (value: string) => void;
  onCreateCommit: () => void;
  onCreateCancel: () => void;
  onRenameValueChange: (value: string) => void;
  onRenameCommit: () => void;
  onRenameCancel: () => void;
  onPathEditStart: () => void;
  onPathEditValueChange: (value: string) => void;
  onPathEditCommit: () => void;
  onPathEditCancel: () => void;
}) {
  const selectedRows = rows.filter((row) => selectedNames.has(row.name));
  const actionRowsFor = (row: FileRow) =>
    selectedNames.has(row.name) && selectedRows.length > 0 ? selectedRows : [row];

  return (
    <section className={styles.filePane}>
      <div className={styles.paneTop}>
        <span className={styles.paneTitle}>远程</span>
        {pathEdit?.scope === 'remote' ? (
          <input
            autoFocus
            className={styles.pathInput}
            value={pathEdit.value}
            onChange={(event) => onPathEditValueChange(event.target.value)}
            onBlur={onPathEditCommit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onPathEditCommit();
              if (event.key === 'Escape') onPathEditCancel();
            }}
          />
        ) : (
          <button type="button" className={styles.pathBox} title={path} onClick={onPathEditStart}>
            {path}
          </button>
        )}
        <button
          type="button"
          className={styles.paneAction}
          title="刷新远程目录"
          disabled={loading}
          onClick={onRefresh}
        >
          <RefreshIcon />
        </button>
      </div>

      <SortableTableHeader sort={sort} onSort={onSort} />

      <ContextMenu
        items={[
          {
            label: '新建文件夹',
            icon: <MenuIcon name="folder" />,
            onClick: onCreateDir,
          },
          {
            label: '刷新',
            onClick: onRefresh,
          },
        ]}
      >
        <div
          className={styles.fileRows}
          tabIndex={0}
          onClick={(event: MouseEvent<HTMLDivElement>) => {
            if (event.target === event.currentTarget) onClearSelection();
          }}
          onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
              event.preventDefault();
              onSelectAll();
            }
          }}
        >
          {loading ? (
            <div className={styles.paneMessage}>加载远程目录中…</div>
          ) : error ? (
            <PaneNotice tone="error" title="远程目录加载失败" message={error} />
          ) : rows.length === 0 && !parent ? (
            <div className={styles.paneMessage}>目录为空</div>
          ) : (
            <>
              {parent && (
                <button
                  type="button"
                  className={styles.fileRow}
                  onClick={onOpenParent}
                  title="返回上级目录"
                >
                  <span className={styles.nameCell}>
                    <FileIcon kind="parent" />
                    <span className={`${styles.fileName} ${styles.directoryName}`}>..</span>
                  </span>
                  <span className={styles.sizeCell}>-</span>
                  <span className={styles.timeCell}>上级</span>
                </button>
              )}
              {createEdit?.scope === 'remote' && (
                <div className={styles.fileRow}>
                  <span className={styles.nameCell}>
                    <FileIcon kind="folder" />
                    <input
                      autoFocus
                      className={styles.renameInput}
                      value={createEdit.value}
                      placeholder="新建文件夹"
                      onChange={(event) => onCreateValueChange(event.target.value)}
                      onBlur={onCreateCommit}
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') onCreateCommit();
                        if (event.key === 'Escape') onCreateCancel();
                      }}
                    />
                  </span>
                  <span className={styles.sizeCell}>-</span>
                  <span className={styles.timeCell}>新建</span>
                </div>
              )}
              {rows.map((row) => (
                <ContextMenu
                  key={row.path || row.name}
                  items={
                    [
                      row.isDir
                        ? {
                            label: '进入目录',
                            icon: <MenuIcon name="enter" />,
                            onClick: () => {
                              if (row.path) onOpenDir(row.path);
                            },
                          }
                        : null,
                      {
                        label:
                          selectedNames.has(row.name) && selectedRows.length > 1
                            ? `下载选中 ${selectedRows.length} 项`
                            : '下载到本地',
                        icon: <MenuIcon name="download" />,
                        onClick: () => onDownload(actionRowsFor(row)),
                      },
                      {
                        label: '新建文件夹',
                        icon: <MenuIcon name="folder" />,
                        onClick: onCreateDir,
                      },
                      {
                        label: '重命名',
                        icon: <MenuIcon name="rename" />,
                        disabled: actionRowsFor(row).length !== 1,
                        onClick: () => onRename(row),
                      },
                      {
                        label: '复制路径',
                        icon: <MenuIcon name="copy" />,
                        onClick: () => copyText(row.path),
                      },
                      'separator',
                      {
                        label:
                          selectedNames.has(row.name) && selectedRows.length > 1
                            ? `删除选中 ${selectedRows.length} 项`
                            : '删除',
                        icon: <MenuIcon name="delete" />,
                        danger: true,
                        onClick: () => onDelete(actionRowsFor(row)),
                      },
                    ].filter(Boolean) as ContextMenuItem[]
                  }
                >
                  <button
                    type="button"
                    className={`${styles.fileRow} ${selectedNames.has(row.name) ? styles.selected : ''}`}
                    onClick={(event: MouseEvent<HTMLButtonElement>) =>
                      onSelect(row.name, event.metaKey || event.ctrlKey, event.shiftKey)
                    }
                    onContextMenu={() => {
                      if (!selectedNames.has(row.name)) onSelect(row.name, false, false);
                    }}
                    onDoubleClick={() => {
                      if (row.isDir && row.path) onOpenDir(row.path);
                    }}
                    title={row.isDir ? '双击进入远程目录' : row.name}
                  >
                    <span className={styles.nameCell}>
                      <FileIcon kind={row.kind} />
                      {renameEdit?.scope === 'remote' && renameEdit.row.path === row.path ? (
                        <input
                          autoFocus
                          className={styles.renameInput}
                          value={renameEdit.value}
                          onChange={(event) => onRenameValueChange(event.target.value)}
                          onBlur={onRenameCommit}
                          onClick={(event) => event.stopPropagation()}
                          onDoubleClick={(event) => event.stopPropagation()}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') onRenameCommit();
                            if (event.key === 'Escape') onRenameCancel();
                          }}
                        />
                      ) : (
                        <span
                          className={`${styles.fileName} ${
                            row.isDir ? styles.directoryName : styles[`fileName-${row.kind}`]
                          }`}
                        >
                          {row.name}
                        </span>
                      )}
                    </span>
                    <span className={styles.sizeCell}>{row.size}</span>
                    <span className={styles.timeCell}>{row.modified}</span>
                  </button>
                </ContextMenu>
              ))}
            </>
          )}
        </div>
      </ContextMenu>
    </section>
  );
}

function SFTPView() {
  const sessions = useSftpStore((s) => s.sessions);
  const activeId = useSftpStore((s) => s.activeId);
  const closeSession = useSftpStore((s) => s.closeSession);
  const setCurrentPath = useSftpStore((s) => s.setCurrentPath);
  const setSessionStatus = useSftpStore((s) => s.setSessionStatus);
  const setSelectionSummary = useSftpStore((s) => s.setSelectionSummary);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const activeSession = sessions.find((session) => session.connectionId === activeId);
  const activeConnectionId = activeSession?.connectionId;
  const activeRemotePath = activeSession?.currentPath || activeSession?.initialPath || '/';
  const [localListing, setLocalListing] = useState<LocalDirectoryListing | null>(null);
  const [remoteListing, setRemoteListing] = useState<RemoteDirectoryListing | null>(null);
  const [localPath, setLocalPath] = useState<string | undefined>();
  const [remotePath, setRemotePath] = useState<string | undefined>();
  const [localLoading, setLocalLoading] = useState(false);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [localError, setLocalError] = useState('');
  const [remoteError, setRemoteError] = useState('');
  const [localSelectedNames, setLocalSelectedNames] = useState<Set<string>>(new Set());
  const [remoteSelectedNames, setRemoteSelectedNames] = useState<Set<string>>(new Set());
  const [localSort, setLocalSort] = useState<SortState>({ key: 'name', direction: 'asc' });
  const [remoteSort, setRemoteSort] = useState<SortState>({ key: 'name', direction: 'asc' });
  const [createEdit, setCreateEdit] = useState<CreateEditState | null>(null);
  const [renameEdit, setRenameEdit] = useState<RenameEditState | null>(null);
  const [pathEdit, setPathEdit] = useState<PathEditState | null>(null);
  const [toasts, setToasts] = useState<ToastState[]>([]);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const localCacheRef = useRef<Map<string, LocalDirectoryListing>>(new Map());
  const remoteCacheRef = useRef<Map<string, RemoteDirectoryListing>>(new Map());
  const lastLocalSelectedRef = useRef<string | null>(null);
  const lastRemoteSelectedRef = useRef<string | null>(null);
  const editCommitRef = useRef(false);
  const toastIdRef = useRef(0);
  const activeConnectionIdRef = useRef<string | null>(null);
  const transferTargetsRef = useRef<
    Map<
      string,
      {
        type: 'upload' | 'download';
        path: string;
        connectionId?: string;
        sourcePath: string;
        total?: number | null;
        isDir?: boolean;
      }
    >
  >(new Map());

  activeConnectionIdRef.current = activeConnectionId ?? null;

  const localRows = useMemo(
    () => sortRows(toLocalRows(localListing), localSort),
    [localListing, localSort]
  );
  const remoteRows = useMemo(
    () => sortRows(toRemoteRows(remoteListing), remoteSort),
    [remoteListing, remoteSort]
  );

  useEffect(() => {
    const remoteSummary = summarizeSelection(remoteRows, remoteSelectedNames);
    if (remoteSummary.count > 0) {
      setSelectionSummary({ scope: 'remote', ...remoteSummary });
      return;
    }

    const localSummary = summarizeSelection(localRows, localSelectedNames);
    if (localSummary.count > 0) {
      setSelectionSummary({ scope: 'local', ...localSummary });
      return;
    }

    setSelectionSummary({ scope: null, count: 0, totalSize: null });
  }, [localRows, localSelectedNames, remoteRows, remoteSelectedNames, setSelectionSummary]);

  const showToast = useCallback((message: string, tone: ToastState['tone'] = 'error') => {
    const id = toastIdRef.current++;
    setToasts((current) => [...current, { id, tone, message }]);
    window.setTimeout(
      () => {
        setToasts((current) => current.filter((toast) => toast.id !== id));
      },
      tone === 'error' ? 5200 : 3200
    );
  }, []);

  const requestConfirm = useCallback(
    (options: Omit<ConfirmState, 'resolve'>) =>
      new Promise<boolean>((resolve) => {
        setConfirmState({ ...options, resolve });
      }),
    []
  );

  const closeConfirm = useCallback((confirmed: boolean) => {
    setConfirmState((current) => {
      current?.resolve(confirmed);
      return null;
    });
  }, []);

  const loadLocalDirectory = useCallback(async (path?: string, force = false) => {
    if (!isLocalFileApiAvailable()) {
      setLocalListing(null);
      setLocalError('当前环境不支持读取本地目录，请在 Tauri 客户端中使用。');
      return;
    }

    const cacheKey = path || '';
    if (!force) {
      const cached = localCacheRef.current.get(cacheKey);
      if (cached) {
        setLocalListing(cached);
        setLocalPath(cached.path);
        setLocalSelectedNames(new Set());
        lastLocalSelectedRef.current = null;
        setLocalError('');
        return;
      }
    }

    setLocalLoading(true);
    setLocalError('');
    try {
      const listing = await listLocalDir(path);
      localCacheRef.current.set(cacheKey, listing);
      localCacheRef.current.set(listing.path, listing);
      setLocalListing(listing);
      setLocalPath(listing.path);
      setLocalSelectedNames(new Set());
      lastLocalSelectedRef.current = null;
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setLocalLoading(false);
    }
  }, []);

  const loadRemoteDirectory = useCallback(
    async (path?: string, force = false) => {
      const connectionId = activeConnectionId;
      if (!connectionId) return;
      if (!isLocalFileApiAvailable()) {
        setRemoteListing(null);
        const message = '当前环境不支持读取远程目录，请在 Tauri 客户端中使用。';
        setRemoteError(message);
        setSessionStatus(connectionId, 'error', message);
        return;
      }

      const cacheKey = `${connectionId}:${path || ''}`;
      if (!force) {
        const cached = remoteCacheRef.current.get(cacheKey);
        if (cached) {
          if (activeConnectionIdRef.current !== connectionId) return;
          setRemoteListing(cached);
          setRemotePath(cached.path);
          setCurrentPath(connectionId, cached.path);
          setSessionStatus(connectionId, 'connected');
          setRemoteSelectedNames(new Set());
          lastRemoteSelectedRef.current = null;
          setRemoteError('');
          return;
        }
      }

      setRemoteLoading(true);
      setRemoteError('');
      setSessionStatus(connectionId, 'connecting');
      try {
        const listing = await listRemoteDir(connectionId, path);
        remoteCacheRef.current.set(cacheKey, listing);
        remoteCacheRef.current.set(`${connectionId}:${listing.path}`, listing);
        if (activeConnectionIdRef.current !== connectionId) return;
        setRemoteListing(listing);
        setRemotePath(listing.path);
        setCurrentPath(connectionId, listing.path);
        setSessionStatus(connectionId, 'connected');
        setRemoteSelectedNames(new Set());
        lastRemoteSelectedRef.current = null;
      } catch (err) {
        if (activeConnectionIdRef.current !== connectionId) return;
        const message = getSftpErrorMessage(err);
        setRemoteError(message);
        setSessionStatus(connectionId, 'error', message);
      } finally {
        if (activeConnectionIdRef.current === connectionId) setRemoteLoading(false);
      }
    },
    [activeConnectionId, setCurrentPath, setSessionStatus]
  );

  const selectLocal = useCallback(
    (name: string, additive: boolean, range: boolean) => {
      setLocalSelectedNames((current) => {
        if (range) {
          const ranged = selectRange(localRows, lastLocalSelectedRef.current, name);
          if (ranged) {
            if (!additive) return ranged;
            const next = new Set(current);
            for (const item of ranged) next.add(item);
            return next;
          }
        }
        lastLocalSelectedRef.current = name;
        if (!additive) return new Set([name]);
        const next = new Set(current);
        if (next.has(name)) next.delete(name);
        else next.add(name);
        return next;
      });
    },
    [localRows]
  );

  const selectRemote = useCallback(
    (name: string, additive: boolean, range: boolean) => {
      setRemoteSelectedNames((current) => {
        if (range) {
          const ranged = selectRange(remoteRows, lastRemoteSelectedRef.current, name);
          if (ranged) {
            if (!additive) return ranged;
            const next = new Set(current);
            for (const item of ranged) next.add(item);
            return next;
          }
        }
        lastRemoteSelectedRef.current = name;
        if (!additive) return new Set([name]);
        const next = new Set(current);
        if (next.has(name)) next.delete(name);
        else next.add(name);
        return next;
      });
    },
    [remoteRows]
  );

  const handleUpload = useCallback(
    async (rows: FileRow[]) => {
      if (!activeConnectionId || rows.length === 0) return;
      const targetRemoteDir = remoteListing?.path || remotePath || activeRemotePath;
      for (const row of rows) {
        if (!row.path) continue;
        try {
          const targetPath = joinPath(targetRemoteDir, row.name);
          const exists = await remotePathExists(activeConnectionId, targetPath);
          if (
            exists &&
            !(await requestConfirm({
              title: '覆盖远程项目',
              message: `远程已存在「${row.name}」，是否覆盖？`,
              confirmLabel: '覆盖',
            }))
          ) {
            continue;
          }
          const task = await uploadLocalToRemote(activeConnectionId, row.path, targetRemoteDir);
          transferTargetsRef.current.set(task.taskId, {
            type: 'upload',
            path: targetRemoteDir,
            connectionId: activeConnectionId,
            sourcePath: row.path,
          });
        } catch (err) {
          showToast(`上传失败：${getSftpErrorMessage(err)}`);
        }
      }
    },
    [
      activeConnectionId,
      activeRemotePath,
      remoteListing?.path,
      remotePath,
      requestConfirm,
      showToast,
    ]
  );

  const handleDownload = useCallback(
    async (rows: FileRow[]) => {
      if (!activeConnectionId || rows.length === 0) return;
      const targetLocalDir = localListing?.path || localPath;
      if (!targetLocalDir) return;
      for (const row of rows) {
        if (!row.path) continue;
        try {
          const targetPath = joinPath(targetLocalDir, row.name);
          const exists = await localPathExists(targetPath);
          if (
            exists &&
            !(await requestConfirm({
              title: '覆盖本地项目',
              message: `本地已存在「${row.name}」，是否覆盖？`,
              confirmLabel: '覆盖',
            }))
          ) {
            continue;
          }
          const task = await downloadRemoteToLocal(
            activeConnectionId,
            row.path,
            targetLocalDir,
            row.sizeBytes,
            row.isDir
          );
          transferTargetsRef.current.set(task.taskId, {
            type: 'download',
            path: targetLocalDir,
            connectionId: activeConnectionId,
            sourcePath: row.path,
            total: row.sizeBytes,
            isDir: row.isDir,
          });
        } catch (err) {
          showToast(`下载失败：${getSftpErrorMessage(err)}`);
        }
      }
    },
    [activeConnectionId, localListing?.path, localPath, requestConfirm, showToast]
  );

  const handleDeleteLocal = useCallback(
    async (rows: FileRow[]) => {
      if (rows.length === 0) return;
      const confirmed = await requestConfirm({
        title: '删除本地项目',
        message:
          rows.length === 1
            ? `确定删除本地${rows[0].isDir ? '目录' : '文件'}「${rows[0].name}」吗？`
            : `确定删除选中的 ${rows.length} 个本地项目吗？`,
        confirmLabel: '删除',
        danger: true,
      });
      if (!confirmed) return;
      const currentPath = localListing?.path || localPath;
      for (const row of rows) {
        if (!row.path) continue;
        try {
          await deleteLocalPath(row.path);
        } catch (err) {
          showToast(`删除失败：${getErrorMessage(err)}`);
        }
      }
      if (currentPath) {
        localCacheRef.current.delete(currentPath);
        await loadLocalDirectory(currentPath, true);
      }
    },
    [loadLocalDirectory, localListing?.path, localPath, requestConfirm, showToast]
  );

  const handleDeleteRemote = useCallback(
    async (rows: FileRow[]) => {
      if (!activeConnectionId || rows.length === 0) return;
      const confirmed = await requestConfirm({
        title: '删除远程项目',
        message:
          rows.length === 1
            ? `确定删除远程${rows[0].isDir ? '目录' : '文件'}「${rows[0].name}」吗？`
            : `确定删除选中的 ${rows.length} 个远程项目吗？`,
        confirmLabel: '删除',
        danger: true,
      });
      if (!confirmed) return;
      const currentPath = remoteListing?.path || remotePath || activeRemotePath;
      for (const row of rows) {
        if (!row.path) continue;
        try {
          await deleteRemotePath(activeConnectionId, row.path);
        } catch (err) {
          showToast(`删除失败：${getSftpErrorMessage(err)}`);
        }
      }
      remoteCacheRef.current.delete(`${activeConnectionId}:${currentPath}`);
      await loadRemoteDirectory(currentPath, true);
    },
    [
      activeConnectionId,
      activeRemotePath,
      loadRemoteDirectory,
      remoteListing?.path,
      remotePath,
      requestConfirm,
      showToast,
    ]
  );

  const handleCreateLocalDir = useCallback(async () => {
    setCreateEdit({ scope: 'local', value: '' });
  }, []);

  const handleCreateRemoteDir = useCallback(async () => {
    setCreateEdit({ scope: 'remote', value: '' });
  }, []);

  const handleRenameLocal = useCallback(async (row: FileRow) => {
    if (!row.path) return;
    setRenameEdit({ scope: 'local', row, value: row.name });
  }, []);

  const handleRenameRemote = useCallback(
    async (row: FileRow) => {
      if (!activeConnectionId || !row.path) return;
      setRenameEdit({ scope: 'remote', row, value: row.name });
    },
    [activeConnectionId]
  );

  const handlePathCommit = useCallback(async () => {
    if (editCommitRef.current) return;
    if (!pathEdit) return;
    const path = pathEdit.value.trim();
    if (!path) {
      setPathEdit(null);
      return;
    }

    editCommitRef.current = true;
    try {
      if (pathEdit.scope === 'local') {
        await loadLocalDirectory(path, true);
      } else {
        await loadRemoteDirectory(path, true);
      }
      setPathEdit(null);
    } catch (err) {
      showToast(
        `跳转目录失败：${pathEdit.scope === 'remote' ? getSftpErrorMessage(err) : getErrorMessage(err)}`
      );
    } finally {
      editCommitRef.current = false;
    }
  }, [loadLocalDirectory, loadRemoteDirectory, pathEdit, showToast]);

  const handleCreateCommit = useCallback(async () => {
    if (editCommitRef.current) return;
    if (!createEdit) return;
    const { name, error } = validateNameInput(createEdit.value);
    if (error) {
      showToast(error);
      return;
    }
    if (!name) {
      setCreateEdit(null);
      return;
    }

    editCommitRef.current = true;
    try {
      if (createEdit.scope === 'local') {
        const parent = localListing?.path || localPath;
        if (!parent) return;
        await createLocalDir(parent, name);
        setCreateEdit(null);
        localCacheRef.current.delete(parent);
        await loadLocalDirectory(parent, true);
        return;
      }

      if (!activeConnectionId) return;
      const parent = remoteListing?.path || remotePath || activeRemotePath;
      await createRemoteDir(activeConnectionId, parent, name);
      setCreateEdit(null);
      remoteCacheRef.current.delete(`${activeConnectionId}:${parent}`);
      await loadRemoteDirectory(parent, true);
    } catch (err) {
      showToast(
        `新建文件夹失败：${
          createEdit.scope === 'remote' ? getSftpErrorMessage(err) : getErrorMessage(err)
        }`
      );
    } finally {
      editCommitRef.current = false;
    }
  }, [
    activeConnectionId,
    activeRemotePath,
    createEdit,
    loadLocalDirectory,
    loadRemoteDirectory,
    localListing?.path,
    localPath,
    remoteListing?.path,
    remotePath,
    showToast,
  ]);

  const handleRenameCommit = useCallback(async () => {
    if (editCommitRef.current) return;
    if (!renameEdit) return;
    const { name, error } = validateNameInput(renameEdit.value);
    if (error) {
      showToast(error);
      return;
    }
    if (!name || name === renameEdit.row.name) {
      setRenameEdit(null);
      return;
    }

    editCommitRef.current = true;
    try {
      if (renameEdit.scope === 'local') {
        if (!renameEdit.row.path) return;
        const currentPath = localListing?.path || localPath;
        await renameLocalPath(renameEdit.row.path, name);
        setRenameEdit(null);
        if (currentPath) {
          localCacheRef.current.delete(currentPath);
          await loadLocalDirectory(currentPath, true);
        }
        return;
      }

      if (!activeConnectionId || !renameEdit.row.path) return;
      const currentPath = remoteListing?.path || remotePath || activeRemotePath;
      await renameRemotePath(activeConnectionId, renameEdit.row.path, name);
      setRenameEdit(null);
      remoteCacheRef.current.delete(`${activeConnectionId}:${currentPath}`);
      await loadRemoteDirectory(currentPath, true);
    } catch (err) {
      showToast(
        `重命名失败：${
          renameEdit.scope === 'remote' ? getSftpErrorMessage(err) : getErrorMessage(err)
        }`
      );
    } finally {
      editCommitRef.current = false;
    }
  }, [
    activeConnectionId,
    activeRemotePath,
    loadLocalDirectory,
    loadRemoteDirectory,
    localListing?.path,
    localPath,
    remoteListing?.path,
    remotePath,
    renameEdit,
    showToast,
  ]);

  useEffect(() => {
    void loadLocalDirectory(localPath);
    // 首次加载和显式路径变更由 loadLocalDirectory 控制，避免刷新时重复请求。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!activeConnectionId) {
      setRemoteListing(null);
      setRemotePath(undefined);
      setRemoteSelectedNames(new Set());
      lastRemoteSelectedRef.current = null;
      setRemoteError('');
      remoteCacheRef.current.clear();
      return;
    }
    void loadRemoteDirectory(activeRemotePath);
  }, [activeConnectionId, activeRemotePath, loadRemoteDirectory]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;

    onFileTransferProgress((progress) => {
      if (progress.status !== 'completed') return;
      const target = transferTargetsRef.current.get(progress.taskId);
      if (!target) return;
      transferTargetsRef.current.delete(progress.taskId);
      if (target.type === 'upload' && target.connectionId === activeConnectionId) {
        remoteCacheRef.current.delete(`${target.connectionId}:${target.path}`);
        void loadRemoteDirectory(target.path, true);
        return;
      }
      if (target.type === 'download') {
        localCacheRef.current.delete(target.path);
        void loadLocalDirectory(target.path, true);
      }
    }).then((listener) => {
      if (disposed) {
        listener();
        return;
      }
      unlisten = listener;
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [activeConnectionId, loadLocalDirectory, loadRemoteDirectory]);

  useEffect(() => {
    const handleRetry = (event: Event) => {
      const taskId = (event as CustomEvent<{ taskId?: string }>).detail?.taskId;
      if (!taskId) return;
      const target = transferTargetsRef.current.get(taskId);
      if (!target) return;
      transferTargetsRef.current.delete(taskId);

      if (target.type === 'upload') {
        const connectionId = target.connectionId || activeConnectionId;
        if (!connectionId) return;
        void uploadLocalToRemote(connectionId, target.sourcePath, target.path)
          .then((task) => {
            transferTargetsRef.current.set(task.taskId, { ...target, connectionId });
          })
          .catch((err) => {
            showToast(`重新上传失败：${getSftpErrorMessage(err)}`);
          });
        return;
      }

      const connectionId = target.connectionId || activeConnectionId;
      if (!connectionId) return;
      void downloadRemoteToLocal(
        connectionId,
        target.sourcePath,
        target.path,
        target.total,
        target.isDir
      )
        .then((task) => {
          transferTargetsRef.current.set(task.taskId, { ...target, connectionId });
        })
        .catch((err) => {
          showToast(`重新下载失败：${getSftpErrorMessage(err)}`);
        });
    };

    window.addEventListener('nocterm-sftp-retry', handleRetry);
    return () => window.removeEventListener('nocterm-sftp-retry', handleRetry);
  }, [activeConnectionId, showToast]);

  return (
    <div className={styles.view}>
      <div className={styles.topBar}>
        <button
          className={`${styles.panelToggle} ${!sidebarCollapsed ? styles.on : ''}`}
          title={sidebarCollapsed ? '显示连接面板' : '隐藏连接面板'}
          onClick={toggleSidebar}
        >
          <span
            className={`${styles.toggleIcon} ${
              sidebarCollapsed ? styles.toggleIconLeft : styles.toggleIconRight
            }`}
            aria-hidden="true"
          />
        </button>

        {activeSession && (
          <>
            <div className={styles.sessionBlock}>
              <span
                className={`${styles.statusDot} ${styles[`statusDot-${activeSession.status}`]}`}
              />
              <span className={styles.sessionName}>{activeSession.connectionName}</span>
              <span className={styles.sessionMeta}>
                {activeSession.username}@{activeSession.host}:{activeSession.port}
              </span>
            </div>

            <div className={styles.toolbarSpacer} />

            <button
              className={styles.closeButton}
              title="关闭 SFTP"
              onClick={() => closeSession(activeSession.connectionId)}
            >
              ×
            </button>
          </>
        )}
      </div>

      {!activeSession ? (
        <div className={styles.empty}>
          <div className={styles.emptyState}>
            <svg
              className={styles.emptyIcon}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z" />
              <path d="M8 12h8" />
            </svg>
            <h2 className={styles.emptyTitle}>选择一个远程连接</h2>
            <p className={styles.emptyHint}>
              未连接时隐藏远程操作。连接后会显示本地目录和远程文件区域。
            </p>
          </div>
        </div>
      ) : (
        <main className={styles.manager}>
          <LocalFilePane
            path={localListing?.path || localPath || '~'}
            parent={localListing?.parent ?? null}
            rows={localRows}
            loading={localLoading}
            error={localError}
            selectedNames={localSelectedNames}
            sort={localSort}
            createEdit={createEdit}
            renameEdit={renameEdit}
            pathEdit={pathEdit}
            onSelect={selectLocal}
            onSelectAll={() => {
              setLocalSelectedNames(new Set(localRows.map((row) => row.name)));
              lastLocalSelectedRef.current = localRows[localRows.length - 1]?.name ?? null;
            }}
            onClearSelection={() => {
              setLocalSelectedNames(new Set());
              lastLocalSelectedRef.current = null;
            }}
            onOpenDir={(path) => void loadLocalDirectory(path)}
            onRefresh={() => void loadLocalDirectory(localListing?.path || localPath, true)}
            onSort={(key) => setLocalSort((current) => nextSortState(current, key))}
            onUpload={(rows) => void handleUpload(rows)}
            onCreateDir={() => void handleCreateLocalDir()}
            onRename={(row) => void handleRenameLocal(row)}
            onDelete={(rows) => void handleDeleteLocal(rows)}
            onCreateValueChange={(value) =>
              setCreateEdit((current) => (current ? { ...current, value } : current))
            }
            onCreateCommit={() => void handleCreateCommit()}
            onCreateCancel={() => setCreateEdit(null)}
            onRenameValueChange={(value) =>
              setRenameEdit((current) => (current ? { ...current, value } : current))
            }
            onRenameCommit={() => void handleRenameCommit()}
            onRenameCancel={() => setRenameEdit(null)}
            onPathEditStart={() =>
              setPathEdit({ scope: 'local', value: localListing?.path || localPath || '' })
            }
            onPathEditValueChange={(value) =>
              setPathEdit((current) => (current ? { ...current, value } : current))
            }
            onPathEditCommit={() => void handlePathCommit()}
            onPathEditCancel={() => setPathEdit(null)}
            onOpenParent={() => {
              if (localListing?.parent) void loadLocalDirectory(localListing.parent);
            }}
          />
          <RemoteFilePane
            path={remoteListing?.path || remotePath || activeRemotePath}
            parent={remoteListing?.parent ?? null}
            rows={remoteRows}
            loading={remoteLoading}
            error={remoteError}
            selectedNames={remoteSelectedNames}
            sort={remoteSort}
            createEdit={createEdit}
            renameEdit={renameEdit}
            pathEdit={pathEdit}
            onSelect={selectRemote}
            onSelectAll={() => {
              setRemoteSelectedNames(new Set(remoteRows.map((row) => row.name)));
              lastRemoteSelectedRef.current = remoteRows[remoteRows.length - 1]?.name ?? null;
            }}
            onClearSelection={() => {
              setRemoteSelectedNames(new Set());
              lastRemoteSelectedRef.current = null;
            }}
            onOpenDir={(path) => void loadRemoteDirectory(path)}
            onRefresh={() =>
              void loadRemoteDirectory(remoteListing?.path || remotePath || activeRemotePath, true)
            }
            onSort={(key) => setRemoteSort((current) => nextSortState(current, key))}
            onDownload={(rows) => void handleDownload(rows)}
            onCreateDir={() => void handleCreateRemoteDir()}
            onRename={(row) => void handleRenameRemote(row)}
            onDelete={(rows) => void handleDeleteRemote(rows)}
            onCreateValueChange={(value) =>
              setCreateEdit((current) => (current ? { ...current, value } : current))
            }
            onCreateCommit={() => void handleCreateCommit()}
            onCreateCancel={() => setCreateEdit(null)}
            onRenameValueChange={(value) =>
              setRenameEdit((current) => (current ? { ...current, value } : current))
            }
            onRenameCommit={() => void handleRenameCommit()}
            onRenameCancel={() => setRenameEdit(null)}
            onPathEditStart={() =>
              setPathEdit({
                scope: 'remote',
                value: remoteListing?.path || remotePath || activeRemotePath,
              })
            }
            onPathEditValueChange={(value) =>
              setPathEdit((current) => (current ? { ...current, value } : current))
            }
            onPathEditCommit={() => void handlePathCommit()}
            onPathEditCancel={() => setPathEdit(null)}
            onOpenParent={() => {
              if (remoteListing?.parent) void loadRemoteDirectory(remoteListing.parent);
            }}
          />
        </main>
      )}
      {confirmState && (
        <div className={styles.confirmLayer}>
          <section className={styles.confirmDialog} role="dialog" aria-modal="true">
            <h3>{confirmState.title}</h3>
            <p>{confirmState.message}</p>
            <div className={styles.confirmActions}>
              <button type="button" onClick={() => closeConfirm(false)}>
                取消
              </button>
              <button
                type="button"
                className={confirmState.danger ? styles.dangerButton : styles.primaryButton}
                onClick={() => closeConfirm(true)}
              >
                {confirmState.confirmLabel || '确认'}
              </button>
            </div>
          </section>
        </div>
      )}
      {toasts.length > 0 && (
        <div className={styles.toastStack}>
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`${styles.toast} ${
                toast.tone === 'error'
                  ? styles.toastError
                  : toast.tone === 'success'
                    ? styles.toastSuccess
                    : ''
              }`}
            >
              {toast.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default SFTPView;
