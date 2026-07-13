import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ServerConnection } from '../connection/connection-types';
import { getSftpErrorMessage } from '../sftp/sftp-error';
import { DEFAULT_MONITOR_SETTINGS } from '../../shared/config/runtime-defaults';
import { collectServerMetrics, isMonitorMetricsAvailable } from './monitor-api';
import {
  readMetricsCache,
  scheduleMetricsCacheWrite,
  type MetricCollectionState,
} from './monitor-metrics-cache';

const MONITOR_REFRESH_SECONDS = DEFAULT_MONITOR_SETTINGS.refreshSeconds;
const MONITOR_FAILURE_RETRY_SECONDS = DEFAULT_MONITOR_SETTINGS.failureRetrySeconds;
const MONITOR_COLLECT_CONCURRENCY = DEFAULT_MONITOR_SETTINGS.collectConcurrency;
const MONITOR_INITIAL_COLLECT_DELAY = DEFAULT_MONITOR_SETTINGS.initialCollectDelayMs;
const MONITOR_COLLECT_STAGGER_MS = DEFAULT_MONITOR_SETTINGS.collectStaggerMs;
const MONITOR_IDLE_COLLECT_TIMEOUT = 2_000;

type IdleHandle = number;

function getLatestCollectedAt(collections: Record<string, MetricCollectionState>) {
  return Object.values(collections).reduce((latest, state) => {
    const collectedAt = state.data?.collectedAt ?? 0;
    return Math.max(latest, collectedAt);
  }, 0);
}

function hasPendingCollection(
  connections: ServerConnection[],
  collections: Record<string, MetricCollectionState>
) {
  const now = Date.now();
  return connections.some((connection) => {
    const state = collections[connection.connectionId];
    if (state?.collecting) return false;
    if (state?.error && !state.data) return false;
    if (!state?.data) return true;
    return now - state.data.collectedAt >= MONITOR_REFRESH_SECONDS * 1000;
  });
}

function getRefreshSecondsLeft(lastCollectedAt: number) {
  if (lastCollectedAt <= 0) return 0;
  const nextRefreshAt = lastCollectedAt + MONITOR_REFRESH_SECONDS * 1000;
  return Math.max(0, Math.ceil((nextRefreshAt - Date.now()) / 1000));
}

function getRetrySecondsLeft(lastFailedAt: number) {
  if (lastFailedAt <= 0) return 0;
  const nextRetryAt = lastFailedAt + MONITOR_FAILURE_RETRY_SECONDS * 1000;
  return Math.max(0, Math.ceil((nextRetryAt - Date.now()) / 1000));
}

export function getNextRefreshSecondsLeft(lastCollectedAt: number, lastFailedAt: number) {
  return Math.max(getRefreshSecondsLeft(lastCollectedAt), getRetrySecondsLeft(lastFailedAt));
}

function wait(ms: number) {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

interface UseMonitorCollectionOptions {
  collectableConnections: ServerConnection[];
  scopeInitialized: boolean;
  autoCollectEnabled?: boolean;
}

export function useMonitorCollection({
  collectableConnections,
  scopeInitialized,
  autoCollectEnabled = true,
}: UseMonitorCollectionOptions) {
  const initialMetricCollections = useMemo(() => readMetricsCache(), []);
  const [metricCollections, setMetricCollections] =
    useState<Record<string, MetricCollectionState>>(initialMetricCollections);
  const [lastCollectedAt, setLastCollectedAt] = useState(() =>
    getLatestCollectedAt(initialMetricCollections)
  );
  const [lastFailedAt, setLastFailedAt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const collectingRef = useRef(false);
  const initialCollectTimerRef = useRef<number | null>(null);
  const idleCollectHandleRef = useRef<IdleHandle | null>(null);
  const disposedRef = useRef(false);

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      if (initialCollectTimerRef.current !== null) {
        window.clearTimeout(initialCollectTimerRef.current);
        initialCollectTimerRef.current = null;
      }
      if (idleCollectHandleRef.current !== null && 'cancelIdleCallback' in window) {
        window.cancelIdleCallback(idleCollectHandleRef.current);
        idleCollectHandleRef.current = null;
      }
    };
  }, []);

  const runCollection = useCallback(async () => {
    if (collectingRef.current || disposedRef.current) return;

    collectingRef.current = true;
    setRefreshing(true);
    let hasSuccessfulResult = false;

    try {
      if (!isMonitorMetricsAvailable() || collectableConnections.length === 0) return;

      for (
        let index = 0;
        index < collectableConnections.length;
        index += MONITOR_COLLECT_CONCURRENCY
      ) {
        if (disposedRef.current) break;

        const batch = collectableConnections.slice(index, index + MONITOR_COLLECT_CONCURRENCY);
        setMetricCollections((current) => {
          const next = { ...current };
          for (const connection of batch) {
            const connectionId = connection.connectionId;
            next[connectionId] = { ...next[connectionId], collecting: true };
          }
          return next;
        });

        const results = await Promise.all(
          batch.map(async (connection) => {
            const connectionId = connection.connectionId;
            try {
              const data = await collectServerMetrics(connectionId);
              return { connectionId, data };
            } catch (error) {
              return { connectionId, error: getSftpErrorMessage(error) };
            }
          })
        );
        if (disposedRef.current) break;
        hasSuccessfulResult ||= results.some((result) => 'data' in result);

        setMetricCollections((current) => {
          const next = {
            ...current,
            ...Object.fromEntries(
              results.map((result) => [
                result.connectionId,
                'data' in result
                  ? { data: result.data, error: undefined, collecting: false }
                  : {
                      ...current[result.connectionId],
                      error: result.error,
                      collecting: false,
                    },
              ])
            ),
          };
          const latestCollectedAt = getLatestCollectedAt(next);
          setLastCollectedAt(latestCollectedAt);
          scheduleMetricsCacheWrite(next);
          return next;
        });

        if (index + MONITOR_COLLECT_CONCURRENCY < collectableConnections.length) {
          await wait(MONITOR_COLLECT_STAGGER_MS);
        }
      }
    } finally {
      collectingRef.current = false;
      if (!disposedRef.current) {
        if (!hasSuccessfulResult) {
          setLastFailedAt(Date.now());
        } else {
          setLastFailedAt(0);
        }
        setRefreshing(false);
      }
    }
  }, [collectableConnections]);

  useEffect(() => {
    if (!autoCollectEnabled) return;
    if (!scopeInitialized || collectableConnections.length === 0) return;

    const needsCollection = hasPendingCollection(collectableConnections, metricCollections);
    if (!needsCollection && getNextRefreshSecondsLeft(lastCollectedAt, lastFailedAt) > 0) return;

    if (initialCollectTimerRef.current !== null) {
      window.clearTimeout(initialCollectTimerRef.current);
    }

    initialCollectTimerRef.current = window.setTimeout(() => {
      initialCollectTimerRef.current = null;
      if ('requestIdleCallback' in window) {
        idleCollectHandleRef.current = window.requestIdleCallback(
          () => {
            idleCollectHandleRef.current = null;
            void runCollection();
          },
          { timeout: MONITOR_IDLE_COLLECT_TIMEOUT }
        );
        return;
      }
      void runCollection();
    }, MONITOR_INITIAL_COLLECT_DELAY);

    return () => {
      if (initialCollectTimerRef.current !== null) {
        window.clearTimeout(initialCollectTimerRef.current);
        initialCollectTimerRef.current = null;
      }
      if (idleCollectHandleRef.current !== null && 'cancelIdleCallback' in window) {
        window.cancelIdleCallback(idleCollectHandleRef.current);
        idleCollectHandleRef.current = null;
      }
    };
  }, [
    collectableConnections,
    collectableConnections.length,
    autoCollectEnabled,
    lastCollectedAt,
    lastFailedAt,
    metricCollections,
    runCollection,
    scopeInitialized,
  ]);

  return {
    metricCollections,
    lastCollectedAt,
    lastFailedAt,
    refreshing,
    runCollection,
  };
}
