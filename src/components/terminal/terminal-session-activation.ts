import type { ServerConnection } from '../connection/connection-types';
import { useTerminalStore } from './terminal-store';

type ActivatableConnection = Pick<
  ServerConnection,
  'connectionId' | 'connectionName' | 'host' | 'status' | 'executionTarget'
>;

/** 将已连接的服务器连接同步为当前活跃终端。 */
export function activateTerminalSessionForConnection(connection: ActivatableConnection): boolean {
  const terminalState = useTerminalStore.getState();
  const existingSession = terminalState.sessions.find(
    (session) => session.connectionId === connection.connectionId
  );

  if (existingSession) {
    if (terminalState.activeId !== connection.connectionId) {
      terminalState.setActive(connection.connectionId);
    }
    return true;
  }

  if (connection.status !== 1) return false;

  terminalState.openSession(
    connection.connectionId,
    connection.connectionName,
    connection.host,
    connection.executionTarget
  );
  return true;
}

/** 只激活已存在的终端会话，不因列表单击隐式新建终端。 */
export function activateExistingTerminalSession(connectionId: string): boolean {
  const terminalState = useTerminalStore.getState();
  const existingSession = terminalState.sessions.find(
    (session) => session.connectionId === connectionId
  );
  if (!existingSession) return false;
  if (terminalState.activeId !== connectionId) {
    terminalState.setActive(connectionId);
  }
  return true;
}
