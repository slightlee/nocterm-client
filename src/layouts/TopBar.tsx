import { useState, useEffect, useRef, useMemo, type KeyboardEvent } from 'react';
import { useConnectionStore } from '../components/connection/connection-store';
import type {
  ServerConnection,
  ConnectionSaveDTO,
} from '../components/connection/connection-types';
import {
  getConnectionCredentialNotice,
  isConnectionReady,
} from '../components/connection/connection-types';
import NewConnectionModal from '../components/connection/NewConnectionModal';
import { activateTerminalSessionForConnection } from '../components/terminal/terminal-session-activation';
import styles from './TopBar.module.css';

interface TopBarProps {
  sidebarCollapsed: boolean;
  aiPanelCollapsed: boolean;
  onToggleSidebar: () => void;
  onToggleAIPanel: () => void;
}

interface ParsedAddr {
  username: string;
  host: string;
  port: number;
}

/** 解析 user@host:port 格式，返回解析结果或 null（无效） */
function parseQuickConnect(input: string): ParsedAddr | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  let username = 'root';
  let addrPart = trimmed;

  const atIndex = trimmed.lastIndexOf('@');
  if (atIndex > 0) {
    username = trimmed.slice(0, atIndex);
    addrPart = trimmed.slice(atIndex + 1);
  }

  let host: string;
  let port = 22;

  // IPv6: [::1]:22
  if (addrPart.startsWith('[')) {
    const closeBracket = addrPart.indexOf(']');
    if (closeBracket === -1) return null;
    host = addrPart.slice(1, closeBracket);
    const rest = addrPart.slice(closeBracket + 1);
    if (rest.startsWith(':')) {
      const p = parseInt(rest.slice(1), 10);
      if (isNaN(p) || p < 1 || p > 65535) return null;
      port = p;
    }
  } else {
    const lastColon = addrPart.lastIndexOf(':');
    if (lastColon > 0 && !addrPart.includes('[')) {
      host = addrPart.slice(0, lastColon);
      const p = parseInt(addrPart.slice(lastColon + 1), 10);
      if (isNaN(p) || p < 1 || p > 65535) return null;
      port = p;
    } else {
      host = addrPart;
    }
  }

  if (!host) return null;
  return { username, host, port };
}

/** 模糊搜索：支持 user@host:port 格式，拆分各部分分别匹配 */
function matchConnection(conn: ServerConnection, query: string): boolean {
  const q = query.toLowerCase().trim();
  if (!q) return false;

  // 尝试按 user@host:port 解析，各部分独立匹配
  const parsed = parseQuickConnect(q);
  if (parsed) {
    const userMatch = conn.username.toLowerCase().includes(parsed.username.toLowerCase());
    const hostMatch = conn.host.toLowerCase().includes(parsed.host.toLowerCase());
    // username@host 格式：两部分都要匹配
    const hasAt = q.includes('@');
    if (hasAt) return userMatch && hostMatch;
    // 只有 host 或 host:port，只匹配 host
    return hostMatch;
  }

  // 非结构化关键词，全局模糊匹配
  return (
    conn.connectionName.toLowerCase().includes(q) ||
    conn.host.toLowerCase().includes(q) ||
    conn.username.toLowerCase().includes(q)
  );
}

function TopBar({
  sidebarCollapsed,
  aiPanelCollapsed,
  onToggleSidebar,
  onToggleAIPanel,
}: TopBarProps) {
  const [quickConnectValue, setQuickConnectValue] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalEditing, setModalEditing] = useState<ServerConnection | null>(null);
  const [modalInitialValues, setModalInitialValues] = useState<Partial<ConnectionSaveDTO>>({});
  const [modalCredentialNotice, setModalCredentialNotice] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const { connections, connectToServer } = useConnectionStore();

  // 过滤匹配的连接
  const matchedConnections = useMemo(() => {
    if (!quickConnectValue.trim()) return [];
    return connections.filter((c) => matchConnection(c, quickConnectValue));
  }, [connections, quickConnectValue]);

  // 是否显示创建选项（无匹配 + 输入可解析）
  const showCreateOption = useMemo(() => {
    if (matchedConnections.length > 0) return false;
    return parseQuickConnect(quickConnectValue) !== null;
  }, [matchedConnections, quickConnectValue]);

  // 下拉总项数
  const totalItems = matchedConnections.length + (showCreateOption ? 1 : 0);

  // 输入变化时重置选中索引、展开下拉
  useEffect(() => {
    setSelectedIndex(0);
    setIsOpen(quickConnectValue.trim().length > 0);
  }, [quickConnectValue]);

  // 点击外部关闭
  useEffect(() => {
    if (!isOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [isOpen]);

  const handleConnect = async (conn: ServerConnection) => {
    setIsOpen(false);
    setQuickConnectValue('');
    if (conn.status === 1) {
      activateTerminalSessionForConnection(conn);
      return;
    }
    if (!isConnectionReady(conn)) {
      setModalEditing(conn);
      setModalInitialValues({});
      setModalCredentialNotice(getConnectionCredentialNotice(conn));
      setModalOpen(true);
      return;
    }
    await connectToServer(conn.connectionId);
    activateTerminalSessionForConnection({ ...conn, status: 1 });
  };

  const handleOpenCreateModal = () => {
    const parsed = parseQuickConnect(quickConnectValue);
    if (!parsed) return;

    setIsOpen(false);
    setModalEditing(null);
    setModalCredentialNotice('');
    setModalInitialValues({
      connectionName: `${parsed.username}@${parsed.host}`,
      host: parsed.host,
      port: parsed.port,
      username: parsed.username,
      remark: '通过快速连接创建',
    });
    setModalOpen(true);
  };

  const handleModalClose = () => {
    setModalOpen(false);
    setModalEditing(null);
    setModalCredentialNotice('');
    setQuickConnectValue('');
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen || totalItems === 0) {
      if (e.key === 'Escape') {
        setIsOpen(false);
        inputRef.current?.blur();
      }
      return;
    }

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setSelectedIndex((i) => (i + 1) % totalItems);
        break;
      case 'ArrowUp':
        e.preventDefault();
        setSelectedIndex((i) => (i - 1 + totalItems) % totalItems);
        break;
      case 'Enter':
        e.preventDefault();
        if (selectedIndex < matchedConnections.length) {
          handleConnect(matchedConnections[selectedIndex]);
        } else if (showCreateOption) {
          handleOpenCreateModal();
        }
        break;
      case 'Escape':
        e.preventDefault();
        setIsOpen(false);
        inputRef.current?.blur();
        break;
    }
  };

  return (
    <header className={styles.topbar}>
      <div className={styles.logo}>N</div>
      <span className={styles.appName}>
        Nocterm <span className={styles.appNameSub}>AI Terminal</span>
      </span>

      <div className={styles.quickConnect} ref={containerRef}>
        <input
          ref={inputRef}
          type="text"
          className={styles.quickConnectInput}
          placeholder="搜索或快速连接"
          spellCheck={false}
          value={quickConnectValue}
          onChange={(e) => setQuickConnectValue(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => {
            if (quickConnectValue.trim()) setIsOpen(true);
          }}
        />
        {isOpen && totalItems > 0 && (
          <div className={styles.dropdown}>
            {matchedConnections.map((conn, i) => (
              <div
                key={conn.connectionId}
                className={`${styles.dropdownItem} ${i === selectedIndex ? styles.highlighted : ''}`}
                onMouseEnter={() => setSelectedIndex(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleConnect(conn);
                }}
              >
                <span
                  className={`${styles.statusDot} ${conn.status === 1 ? styles.statusConnected : ''}`}
                />
                <div className={styles.itemInfo}>
                  <span className={styles.itemName}>{conn.connectionName}</span>
                  <span className={styles.itemHost}>
                    {conn.username}@{conn.host}:{conn.port}
                  </span>
                </div>
              </div>
            ))}
            {showCreateOption && (
              <>
                {matchedConnections.length > 0 && <div className={styles.separator} />}
                <div
                  className={`${styles.dropdownItem} ${selectedIndex === matchedConnections.length ? styles.highlighted : ''}`}
                  onMouseEnter={() => setSelectedIndex(matchedConnections.length)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleOpenCreateModal();
                  }}
                >
                  <span className={styles.createIcon}>＋</span>
                  <div className={styles.itemInfo}>
                    <span className={styles.itemName}>创建并连接：{quickConnectValue}</span>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <div className={styles.topbarRight}>
        <button
          className={`${styles.topbarBtn} ${!sidebarCollapsed ? styles.active : ''}`}
          title="切换连接面板 (⌘B)"
          onClick={onToggleSidebar}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <rect
              x="4.5"
              y="4.5"
              width="5"
              height="15"
              rx="1"
              stroke="none"
              className={styles.panelSide}
            />
          </svg>
        </button>
        <button
          className={`${styles.topbarBtn} ${!aiPanelCollapsed ? styles.active : ''}`}
          title="切换 Nocterm 面板 (⌘⇧A)"
          onClick={onToggleAIPanel}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <rect
              x="14.5"
              y="4.5"
              width="5"
              height="15"
              rx="1"
              stroke="none"
              className={styles.panelSide}
            />
          </svg>
        </button>
      </div>

      <NewConnectionModal
        open={modalOpen}
        editing={modalEditing}
        initialValues={modalInitialValues}
        credentialNotice={modalCredentialNotice}
        onClose={handleModalClose}
      />
    </header>
  );
}

export default TopBar;
