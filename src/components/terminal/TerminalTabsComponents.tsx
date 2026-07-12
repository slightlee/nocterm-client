import { useCallback, type WheelEvent } from 'react';
import ErrorBoundary from '../../shared/components/ErrorBoundary';
import Terminal, { type TerminalHandle } from './Terminal';
import type { TerminalSession } from './terminal-types';
import styles from './TerminalTabs.module.css';

interface PanelToggleButtonProps {
  collapsed: boolean;
  titleWhenCollapsed: string;
  titleWhenExpanded: string;
  directionWhenCollapsed: 'left' | 'right';
  directionWhenExpanded: 'left' | 'right';
  className?: string;
  onClick: () => void;
}

function PanelToggleButton({
  collapsed,
  titleWhenCollapsed,
  titleWhenExpanded,
  directionWhenCollapsed,
  directionWhenExpanded,
  className = '',
  onClick,
}: PanelToggleButtonProps) {
  const direction = collapsed ? directionWhenCollapsed : directionWhenExpanded;

  return (
    <button
      className={`${styles.panelToggle} ${className} ${!collapsed ? styles.on : ''}`}
      title={collapsed ? titleWhenCollapsed : titleWhenExpanded}
      onClick={onClick}
    >
      <span
        className={`${styles.toggleIcon} ${
          direction === 'left' ? styles.toggleIconLeft : styles.toggleIconRight
        }`}
        aria-hidden="true"
      />
    </button>
  );
}

function TerminalStatusDot({ status }: { status: TerminalSession['wsStatus'] }) {
  return (
    <span
      className={`${styles.tabDot} ${
        status === 'open'
          ? styles.dotConnected
          : status === 'closed' || status === 'error'
            ? styles.dotError
            : status === 'connecting'
              ? styles.dotConnecting
              : ''
      }`}
    />
  );
}

interface TerminalTabBarProps {
  sidebarCollapsed: boolean;
  aiPanelCollapsed: boolean;
  activeId: string | null;
  primaryLocalSession?: TerminalSession;
  tabSessions: TerminalSession[];
  hasSessions: boolean;
  onToggleSidebar: () => void;
  onToggleAIPanel: () => void;
  onTabWheel: (event: WheelEvent<HTMLDivElement>) => void;
  onOpenLocalTerminal: () => void;
  onCreateLocalTerminal: () => void;
  onActivate: (connectionId: string) => void;
  onClose: (connectionId: string) => void;
}

export function TerminalTabBar({
  sidebarCollapsed,
  aiPanelCollapsed,
  activeId,
  primaryLocalSession,
  tabSessions,
  hasSessions,
  onToggleSidebar,
  onToggleAIPanel,
  onTabWheel,
  onOpenLocalTerminal,
  onCreateLocalTerminal,
  onActivate,
  onClose,
}: TerminalTabBarProps) {
  return (
    <div className={styles.tabBar}>
      <PanelToggleButton
        collapsed={sidebarCollapsed}
        titleWhenCollapsed="显示连接面板"
        titleWhenExpanded="隐藏连接面板"
        directionWhenCollapsed="left"
        directionWhenExpanded="right"
        onClick={onToggleSidebar}
      />

      <div className={styles.remoteTabViewport} data-no-window-drag="true" onWheel={onTabWheel}>
        <div className={styles.remoteTabTrack}>
          {/* 仅在主本地会话存在时显示为 tab；关闭后不再退回「打开本地终端」占位。
              冷启动走空态；再开本地走右侧 +。 */}
          {primaryLocalSession && (
            <button
              className={`${styles.localTerminalButton} ${
                activeId === primaryLocalSession.connectionId ? styles.localTerminalActive : ''
              }`}
              title="切换本地终端"
              data-no-window-drag="true"
              onClick={onOpenLocalTerminal}
            >
              <TerminalStatusDot status={primaryLocalSession.wsStatus} />
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <polyline points="4 17 10 11 4 5" />
                <line x1="12" y1="19" x2="20" y2="19" />
              </svg>
              <span>本地终端</span>
              <span
                className={styles.tabClose}
                title="关闭本地终端"
                onClick={(event) => {
                  event.stopPropagation();
                  onClose(primaryLocalSession.connectionId);
                }}
              >
                ×
              </span>
            </button>
          )}

          {tabSessions.map((session) => {
            const isProd = session.kind !== 'local' && /prod|生产/i.test(session.connectionName);
            return (
              <div
                key={session.connectionId}
                className={`${styles.tab} ${session.connectionId === activeId ? styles.active : ''}`}
                data-no-window-drag="true"
                onClick={() => onActivate(session.connectionId)}
              >
                <TerminalStatusDot status={session.wsStatus} />
                <span className={styles.tabName}>{session.connectionName}</span>
                {isProd && <span className={styles.tabBadge}>PROD</span>}
                <span
                  className={styles.tabClose}
                  title="关闭终端"
                  onClick={(event) => {
                    event.stopPropagation();
                    onClose(session.connectionId);
                  }}
                >
                  ×
                </span>
              </div>
            );
          })}

          {hasSessions && (
            <button
              className={styles.newLocalTabButton}
              title="新建本地终端"
              data-no-window-drag="true"
              onClick={onCreateLocalTerminal}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
          )}
        </div>
      </div>

      <PanelToggleButton
        collapsed={aiPanelCollapsed}
        titleWhenCollapsed="显示 Nocterm Agent"
        titleWhenExpanded="隐藏 Nocterm Agent"
        directionWhenCollapsed="right"
        directionWhenExpanded="left"
        className={styles.aiToggle}
        onClick={onToggleAIPanel}
      />
    </div>
  );
}

interface TerminalWorkspaceProps {
  sessions: TerminalSession[];
  activeId: string | null;
  isVisible: boolean;
  hasConnections: boolean;
  onOpenLocalTerminal: () => void;
  onNewConnection: () => void;
  onActivate: (connectionId: string) => void;
  onReconnect: (connectionId: string) => void;
  onTerminalRef: (connectionId: string, handle: TerminalHandle | null) => void;
  onSend: (connectionId: string, data: string) => void;
  onResize: (connectionId: string, cols: number, rows: number) => void;
}

interface TerminalSessionPaneProps {
  session: TerminalSession;
  isActive: boolean;
  isVisible: boolean;
  onActivate: (connectionId: string) => void;
  onReconnect: (connectionId: string) => void;
  onTerminalRef: (connectionId: string, handle: TerminalHandle | null) => void;
  onSend: (connectionId: string, data: string) => void;
  onResize: (connectionId: string, cols: number, rows: number) => void;
}

function TerminalSessionPane({
  session,
  isActive,
  isVisible,
  onActivate,
  onReconnect,
  onTerminalRef,
  onSend,
  onResize,
}: TerminalSessionPaneProps) {
  // 稳定 ref 回调，避免父组件重渲染时反复 null/set 导致输出回放或句柄抖动。
  const handleRef = useCallback(
    (handle: TerminalHandle | null) => {
      onTerminalRef(session.connectionId, handle);
    },
    [onTerminalRef, session.connectionId]
  );

  const handleSend = useCallback(
    (data: string) => {
      onSend(session.connectionId, data);
    },
    [onSend, session.connectionId]
  );

  const handleResize = useCallback(
    (cols: number, rows: number) => {
      onResize(session.connectionId, cols, rows);
    },
    [onResize, session.connectionId]
  );

  return (
    <div
      className={`${styles.terminalWrapper} ${isActive ? '' : styles.hidden}`}
      onMouseDownCapture={() => {
        if (!isActive) {
          onActivate(session.connectionId);
        }
      }}
    >
      <ErrorBoundary
        fallback={
          <div className={styles.errorFallback}>
            <span className={styles.errorIcon}>⚠</span>
            <span>终端异常</span>
            <button
              className={styles.reconnectBtn}
              onClick={() => onReconnect(session.connectionId)}
            >
              重新连接
            </button>
          </div>
        }
      >
        <Terminal
          ref={handleRef}
          session={session}
          onSend={handleSend}
          onResize={handleResize}
          isActive={isVisible && isActive}
          isVisible={isVisible}
        />
      </ErrorBoundary>
    </div>
  );
}

export function TerminalWorkspace({
  sessions,
  activeId,
  isVisible,
  hasConnections,
  onOpenLocalTerminal,
  onNewConnection,
  onActivate,
  onReconnect,
  onTerminalRef,
  onSend,
  onResize,
}: TerminalWorkspaceProps) {
  const emptyTitle = hasConnections ? '还没有打开的终端' : '开始第一个会话';
  const emptyDesc = hasConnections
    ? '从左侧双击连接打开远程终端，或先在本机打开一个 Shell。'
    : '打开本地终端即可使用，也可以先添加一台远程服务器。';

  return (
    <div className={styles.terminalArea}>
      {sessions.length === 0 ? (
        <div className={styles.emptyState}>
          <svg
            className={styles.emptyIcon}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            <rect x="2" y="3" width="20" height="18" rx="2" />
            <polyline points="6 9 10 13 6 17" />
            <line x1="14" y1="17" x2="18" y2="17" />
          </svg>
          <div className={styles.emptyTitle}>{emptyTitle}</div>
          <div className={styles.emptyDesc}>{emptyDesc}</div>
          <div className={styles.emptyActions}>
            <button type="button" className={styles.emptyPrimaryBtn} onClick={onOpenLocalTerminal}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <polyline points="4 17 10 11 4 5" />
                <line x1="12" y1="19" x2="20" y2="19" />
              </svg>
              打开本地终端
            </button>
            <button type="button" className={styles.emptySecondaryBtn} onClick={onNewConnection}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
              新建远程连接
            </button>
          </div>
        </div>
      ) : (
        sessions.map((session) => (
          <TerminalSessionPane
            key={session.connectionId}
            session={session}
            isActive={session.connectionId === activeId}
            isVisible={isVisible}
            onActivate={onActivate}
            onReconnect={onReconnect}
            onTerminalRef={onTerminalRef}
            onSend={onSend}
            onResize={onResize}
          />
        ))
      )}
    </div>
  );
}
