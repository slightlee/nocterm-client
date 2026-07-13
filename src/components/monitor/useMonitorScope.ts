import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ServerConnection } from '../connection/connection-types';
import { readMonitorScopeConfig, saveMonitorScopeConfig } from './monitor-scope-api';

interface UseMonitorScopeOptions {
  connections: ServerConnection[];
  loading: boolean;
}

function isSameSelection(left: string[] | null, right: string[]) {
  if (!left || left.length !== right.length) return false;
  return left.every((id, index) => id === right[index]);
}

export function useMonitorScope({ connections, loading }: UseMonitorScopeOptions) {
  const [scopeSelection, setScopeSelection] = useState<string[]>([]);
  const [scopeInitialized, setScopeInitialized] = useState(false);
  const [scopeConfigLoaded, setScopeConfigLoaded] = useState(false);
  const [persistedScopeSelection, setPersistedScopeSelection] = useState<string[] | null>(null);
  const previousConnectionIdsRef = useRef<string[] | null>(null);
  const lastSavedSelectionRef = useRef<string[] | null>(null);

  useEffect(() => {
    let cancelled = false;

    readMonitorScopeConfig()
      .then((config) => {
        if (cancelled) return;
        const selectedIds = config?.selectedConnectionIds ?? null;
        setPersistedScopeSelection(selectedIds);
        lastSavedSelectionRef.current = selectedIds;
      })
      .catch(() => {
        if (cancelled) return;
        setPersistedScopeSelection(null);
      })
      .finally(() => {
        if (!cancelled) setScopeConfigLoaded(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const connectionIds = useMemo(
    () => connections.map((connection) => connection.connectionId),
    [connections]
  );
  const connectionIdSet = useMemo(() => new Set(connectionIds), [connectionIds]);

  useEffect(() => {
    if (!scopeConfigLoaded) return;

    if (connections.length === 0) {
      setScopeSelection([]);
      setScopeInitialized(false);
      previousConnectionIdsRef.current = [];
      return;
    }

    setScopeSelection((current) => {
      if (!scopeInitialized) {
        if (persistedScopeSelection) {
          return persistedScopeSelection.filter((id) => connectionIdSet.has(id));
        }
        return [];
      }

      const previousConnectionIds = previousConnectionIdsRef.current ?? [];
      const newlyAddedIds = connectionIds.filter((id) => !previousConnectionIds.includes(id));
      if (newlyAddedIds.length === 0) {
        return current.filter((id) => connectionIdSet.has(id));
      }

      const next = current.filter((id) => connectionIdSet.has(id));
      for (const connectionId of newlyAddedIds) {
        if (!next.includes(connectionId)) {
          next.push(connectionId);
        }
      }
      return next;
    });
    previousConnectionIdsRef.current = connectionIds;
    setScopeInitialized(true);
  }, [
    connectionIdSet,
    connectionIds,
    connections.length,
    persistedScopeSelection,
    scopeConfigLoaded,
    scopeInitialized,
  ]);

  useEffect(() => {
    if (!scopeConfigLoaded || !scopeInitialized || loading) return;
    if (isSameSelection(lastSavedSelectionRef.current, scopeSelection)) return;

    lastSavedSelectionRef.current = scopeSelection;
    void saveMonitorScopeConfig(scopeSelection);
  }, [loading, scopeConfigLoaded, scopeInitialized, scopeSelection]);

  const saveScopeSelection = useCallback(async (selectedIds: string[]) => {
    setScopeSelection(selectedIds);
    lastSavedSelectionRef.current = selectedIds;
    await saveMonitorScopeConfig(selectedIds);
  }, []);

  return {
    scopeSelection,
    scopeInitialized,
    saveScopeSelection,
  };
}
