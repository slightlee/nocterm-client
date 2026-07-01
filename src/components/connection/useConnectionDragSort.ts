import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ServerConnection } from './connection-types';

export const UNGROUPED_ID = '__ungrouped__';
export const UNGROUPED_NAME = '未分组';

export interface ConnectionGroupView {
  groupId: string;
  groupName: string;
  connections: ServerConnection[];
}

export type DropPosition = 'before' | 'after' | 'end';

export interface DropTarget {
  groupId: string;
  connectionId?: string;
  position: DropPosition;
}

interface DragState {
  connectionId: string;
  started: boolean;
  startX: number;
  startY: number;
}

interface UseConnectionDragSortOptions {
  connections: ServerConnection[];
  groups: ConnectionGroupView[];
  moveConnection: (id: string, groupId: string | null, sortOrder: number) => Promise<void>;
  onMoveError: (message: string) => void;
}

const DRAG_START_THRESHOLD = 4;

export function getConnectionSortValue(connection: ServerConnection, fallbackIndex = 0) {
  if (typeof connection.sortOrder === 'number') return connection.sortOrder;
  return fallbackIndex * 1000;
}

function getErrorMessage(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

function resolveDropSortOrder(
  connections: ServerConnection[],
  draggingId: string,
  targetConnectionId: string | undefined,
  position: DropPosition
) {
  const list = connections.filter((connection) => connection.connectionId !== draggingId);
  let insertIndex = list.length;

  if (targetConnectionId && position !== 'end') {
    const targetIndex = list.findIndex(
      (connection) => connection.connectionId === targetConnectionId
    );
    if (targetIndex >= 0) {
      insertIndex = position === 'before' ? targetIndex : targetIndex + 1;
    }
  }

  const previous = list[insertIndex - 1];
  const next = list[insertIndex];
  const previousOrder = previous ? getConnectionSortValue(previous) : null;
  const nextOrder = next ? getConnectionSortValue(next) : null;

  if (previousOrder !== null && nextOrder !== null) return (previousOrder + nextOrder) / 2;
  if (previousOrder !== null) return previousOrder + 1000;
  if (nextOrder !== null) return nextOrder - 1000;
  return Date.now();
}

export function useConnectionDragSort({
  connections,
  groups,
  moveConnection,
  onMoveError,
}: UseConnectionDragSortOptions) {
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const dragStateRef = useRef<DragState | null>(null);
  const dropTargetRef = useRef<DropTarget | null>(null);
  const suppressNextClickRef = useRef(false);

  const visibleGroups = useMemo(() => {
    if (!dragState?.started || groups.some((group) => group.groupId === UNGROUPED_ID)) {
      return groups;
    }
    return [{ groupId: UNGROUPED_ID, groupName: UNGROUPED_NAME, connections: [] }, ...groups];
  }, [dragState, groups]);

  useEffect(() => {
    dragStateRef.current = dragState;
  }, [dragState]);

  useEffect(() => {
    dropTargetRef.current = dropTarget;
  }, [dropTarget]);

  const setCurrentDropTarget = useCallback((target: DropTarget | null) => {
    dropTargetRef.current = target;
    setDropTarget(target);
  }, []);

  const beginDrag = useCallback(
    (connectionId: string, clientX: number, clientY: number) => {
      const nextDragState = {
        connectionId,
        started: false,
        startX: clientX,
        startY: clientY,
      };
      dragStateRef.current = nextDragState;
      setDragState(nextDragState);
      setCurrentDropTarget(null);
    },
    [setCurrentDropTarget]
  );

  const shouldSuppressClick = useCallback(() => {
    if (!suppressNextClickRef.current) return false;
    suppressNextClickRef.current = false;
    return true;
  }, []);

  const handleConnectionDrop = useCallback(
    async (target: DropTarget) => {
      const currentDrag = dragStateRef.current;
      if (!currentDrag) return;

      const source = connections.find(
        (connection) => connection.connectionId === currentDrag.connectionId
      );
      const targetGroup = visibleGroups.find((group) => group.groupId === target.groupId);
      if (!source || !targetGroup) return;

      const nextGroupId = target.groupId === UNGROUPED_ID ? null : target.groupId;
      const sortOrder = resolveDropSortOrder(
        targetGroup.connections,
        currentDrag.connectionId,
        target.connectionId,
        target.position
      );

      try {
        await moveConnection(currentDrag.connectionId, nextGroupId, sortOrder);
      } catch (err) {
        onMoveError(`移动连接失败：${getErrorMessage(err)}`);
      } finally {
        setDragState(null);
        dragStateRef.current = null;
        setCurrentDropTarget(null);
      }
    },
    [connections, moveConnection, onMoveError, setCurrentDropTarget, visibleGroups]
  );

  const updateDropTargetFromPoint = useCallback(
    (clientX: number, clientY: number) => {
      const currentDrag = dragStateRef.current;
      if (!currentDrag) return;

      const element = document.elementFromPoint(clientX, clientY);
      if (!(element instanceof HTMLElement)) {
        setCurrentDropTarget(null);
        return;
      }

      const item = element.closest<HTMLElement>('[data-connection-id]');
      if (item) {
        const connectionId = item.dataset.connectionId;
        if (!connectionId || connectionId === currentDrag.connectionId) {
          setCurrentDropTarget(null);
          return;
        }

        const group = item.closest<HTMLElement>('[data-connection-group-id]');
        const groupId = group?.dataset.connectionGroupId;
        if (!groupId) {
          setCurrentDropTarget(null);
          return;
        }

        const rect = item.getBoundingClientRect();
        setCurrentDropTarget({
          groupId,
          connectionId,
          position: clientY < rect.top + rect.height / 2 ? 'before' : 'after',
        });
        return;
      }

      const group = element.closest<HTMLElement>('[data-connection-group-id]');
      const groupId = group?.dataset.connectionGroupId;
      setCurrentDropTarget(groupId ? { groupId, position: 'end' } : null);
    },
    [setCurrentDropTarget]
  );

  useEffect(() => {
    if (!dragState) return;

    const handlePointerMove = (event: PointerEvent) => {
      const distance = Math.hypot(
        event.clientX - dragState.startX,
        event.clientY - dragState.startY
      );
      if (!dragState.started && distance < DRAG_START_THRESHOLD) return;

      event.preventDefault();
      if (!dragState.started) {
        setDragState((current) => {
          if (current?.connectionId !== dragState.connectionId) return current;
          const next = { ...current, started: true };
          dragStateRef.current = next;
          return next;
        });
      }
      updateDropTargetFromPoint(event.clientX, event.clientY);
    };

    const handlePointerUp = (event: PointerEvent) => {
      const currentDrag = dragStateRef.current;
      if (currentDrag?.started) {
        updateDropTargetFromPoint(event.clientX, event.clientY);
      }

      const currentTarget = dropTargetRef.current;
      if (currentDrag?.started && currentTarget) {
        suppressNextClickRef.current = true;
        void handleConnectionDrop(currentTarget);
        return;
      }

      if (currentDrag?.started) {
        suppressNextClickRef.current = true;
      }
      setDragState(null);
      dragStateRef.current = null;
      setCurrentDropTarget(null);
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handlePointerUp, { once: true });
    window.addEventListener('pointercancel', handlePointerUp, { once: true });

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [dragState, handleConnectionDrop, setCurrentDropTarget, updateDropTargetFromPoint]);

  return {
    beginDrag,
    dragState,
    dropTarget,
    shouldSuppressClick,
    visibleGroups,
  };
}
