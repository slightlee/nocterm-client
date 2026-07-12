import { useRef, useCallback, type WheelEvent } from 'react';
import { useTerminalStore } from './terminal-store';
import { useConnectionStore } from '../connection/connection-store';
import { useAppStore } from '../../shared/store/useAppStore';
import { emit } from '../../shared/utils/event-bus';
import { OPEN_NEW_CONNECTION_EVENT } from '../../shared/utils/app-events';
import { TerminalTabBar, TerminalWorkspace } from './TerminalTabsComponents';
import {
  EXTRA_LOCAL_CONNECTION_ID_PREFIX,
  PRIMARY_LOCAL_CONNECTION_ID,
} from './terminal-tabs-model';
import { createTerminalSessionRuntime } from './terminal-session-runtime';
import { useTerminalCwdTracking } from './useTerminalCwdTracking';
import { useRemoteTerminalEnvironmentProbe } from './useRemoteTerminalEnvironmentProbe';
import { useTerminalEventListeners } from './useTerminalEventListeners';
import { useTerminalSessionLifecycle } from './useTerminalSessionLifecycle';
import { useTerminalIoHandlers } from './useTerminalIoHandlers';
import styles from './TerminalTabs.module.css';

interface TerminalTabsProps {
  /** 当前终端工作区是否可见。隐藏时保持会话挂载但暂停输入和 resize。 */
  isVisible?: boolean;
}

/** 终端 Tab 容器：装配 runtime + hooks + UI，不直接持有 Map/Set 细节。 */
function TerminalTabs({ isVisible = true }: TerminalTabsProps) {
  const sessions = useTerminalStore((s) => s.sessions);
  const activeId = useTerminalStore((s) => s.activeId);
  const setActive = useTerminalStore((s) => s.setActive);
  const openLocalSession = useTerminalStore((s) => s.openLocalSession);
  const setWsStatus = useTerminalStore((s) => s.setWsStatus);
  const hasConnections = useConnectionStore((s) => s.connections.length > 0);

  const runtimeRef = useRef(createTerminalSessionRuntime());
  const runtime = runtimeRef.current;

  const connectionIds = sessions.map((s) => s.connectionId).join(',');
  const primaryLocalSession = sessions.find((s) => s.connectionId === PRIMARY_LOCAL_CONNECTION_ID);
  const tabSessions = sessions.filter((s) => s.connectionId !== PRIMARY_LOCAL_CONNECTION_ID);
  const { scheduleCwdParse, clearCwdTracking } = useTerminalCwdTracking();
  const setTerminalError = useCallback(
    (connectionId: string) => setWsStatus(connectionId, 'error'),
    [setWsStatus]
  );
  const remoteEnvironmentProbe = useRemoteTerminalEnvironmentProbe({
    isMounted: () => runtime.isMounted(),
    setTerminalError,
  });
  const { localTerminalEventsReady, tauriSshTerminalEventsReady } = useTerminalEventListeners({
    runtime,
    scheduleCwdParse,
    scheduleRemoteProbe: remoteEnvironmentProbe.scheduleProbe,
  });

  const { handleCloseTab, handleReconnect } = useTerminalSessionLifecycle({
    connectionIds,
    localTerminalEventsReady,
    tauriSshTerminalEventsReady,
    runtime,
    clearCwdTracking,
    remoteProbe: remoteEnvironmentProbe,
  });
  const { handleTerminalRef, handleSend, handleResize } = useTerminalIoHandlers({
    runtime,
    onReconnect: handleReconnect,
    queueRemoteProbeInput: remoteEnvironmentProbe.queueInputIfRunning,
  });

  const createLocalTerminalSession = useCallback(() => {
    const localCount = useTerminalStore
      .getState()
      .sessions.filter((s) => s.kind === 'local').length;
    const connectionId = `${EXTRA_LOCAL_CONNECTION_ID_PREFIX}${Date.now()}`;
    const connectionName = localCount === 0 ? '本地终端' : `本地终端 ${localCount + 1}`;
    openLocalSession(connectionId, connectionName);
  }, [openLocalSession]);

  const handleOpenLocalTerminal = useCallback(() => {
    const primary = useTerminalStore
      .getState()
      .sessions.find((s) => s.connectionId === PRIMARY_LOCAL_CONNECTION_ID);
    if (primary) {
      setActive(primary.connectionId);
      return;
    }

    openLocalSession(PRIMARY_LOCAL_CONNECTION_ID, '本地终端');
  }, [openLocalSession, setActive]);

  const handleNewConnection = useCallback(() => {
    const { sidebarCollapsed, toggleSidebar } = useAppStore.getState();
    if (sidebarCollapsed) {
      toggleSidebar();
    }
    emit(OPEN_NEW_CONNECTION_EVENT);
  }, []);

  const handleTabWheel = useCallback((event: WheelEvent<HTMLDivElement>) => {
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    event.currentTarget.scrollLeft += event.deltaY;
    event.preventDefault();
  }, []);

  const { sidebarCollapsed, aiPanelCollapsed, toggleSidebar, toggleAIPanel } = useAppStore();

  return (
    <div className={styles.container}>
      <TerminalTabBar
        sidebarCollapsed={sidebarCollapsed}
        aiPanelCollapsed={aiPanelCollapsed}
        activeId={activeId}
        primaryLocalSession={primaryLocalSession}
        tabSessions={tabSessions}
        hasSessions={sessions.length > 0}
        onToggleSidebar={toggleSidebar}
        onToggleAIPanel={toggleAIPanel}
        onTabWheel={handleTabWheel}
        onOpenLocalTerminal={handleOpenLocalTerminal}
        onCreateLocalTerminal={createLocalTerminalSession}
        onActivate={setActive}
        onClose={handleCloseTab}
      />

      <TerminalWorkspace
        sessions={sessions}
        activeId={activeId}
        isVisible={isVisible}
        hasConnections={hasConnections}
        onOpenLocalTerminal={handleOpenLocalTerminal}
        onNewConnection={handleNewConnection}
        onActivate={setActive}
        onReconnect={handleReconnect}
        onTerminalRef={handleTerminalRef}
        onSend={handleSend}
        onResize={handleResize}
      />
    </div>
  );
}

export default TerminalTabs;
