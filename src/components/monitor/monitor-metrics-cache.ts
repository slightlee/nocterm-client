import { DEFAULT_MONITOR_SETTINGS } from '../../shared/config/runtime-defaults';
import type { ServerMetrics } from './monitor-api';

export interface MetricCollectionState {
  data?: ServerMetrics;
  error?: string;
  collecting?: boolean;
}

const MONITOR_METRICS_CACHE_KEY = 'nocterm.monitor.metrics.v1';
const MONITOR_METRICS_CACHE_MAX_AGE = DEFAULT_MONITOR_SETTINGS.metricsCacheMaxAgeMs;
const MONITOR_METRICS_CACHE_WRITE_DELAY = 120;

let metricsCacheWriteTimer: number | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isServerMetrics(value: unknown): value is ServerMetrics {
  if (!isRecord(value)) return false;

  return (
    typeof value.connectionId === 'string' &&
    isFiniteNumber(value.collectedAt) &&
    isFiniteNumber(value.cpu) &&
    isFiniteNumber(value.memory) &&
    isFiniteNumber(value.disk) &&
    isFiniteNumber(value.load) &&
    isFiniteNumber(value.uptimeDays) &&
    isFiniteNumber(value.sampleWindowSeconds) &&
    isRecord(value.system) &&
    isRecord(value.process) &&
    isRecord(value.swap) &&
    Array.isArray(value.disks)
  );
}

export function readMetricsCache(): Record<string, MetricCollectionState> {
  if (typeof window === 'undefined') return {};

  try {
    const raw = window.localStorage.getItem(MONITOR_METRICS_CACHE_KEY);
    if (!raw) return {};

    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};

    const now = Date.now();
    return Object.entries(parsed).reduce<Record<string, MetricCollectionState>>(
      (cache, [connectionId, data]) => {
        if (!isServerMetrics(data)) return cache;
        if (now - data.collectedAt > MONITOR_METRICS_CACHE_MAX_AGE) return cache;
        cache[connectionId] = { data, collecting: false };
        return cache;
      },
      {}
    );
  } catch {
    return {};
  }
}

function writeMetricsCache(collections: Record<string, MetricCollectionState>) {
  if (typeof window === 'undefined') return;

  try {
    const cache = Object.fromEntries(
      Object.entries(collections)
        .filter(([, state]) => state.data)
        .map(([connectionId, state]) => [connectionId, state.data])
    );
    window.localStorage.setItem(MONITOR_METRICS_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // 缓存失败不影响监控采集。
  }
}

export function scheduleMetricsCacheWrite(collections: Record<string, MetricCollectionState>) {
  if (typeof window === 'undefined') return;
  if (metricsCacheWriteTimer !== null) {
    window.clearTimeout(metricsCacheWriteTimer);
  }

  metricsCacheWriteTimer = window.setTimeout(() => {
    metricsCacheWriteTimer = null;
    writeMetricsCache(collections);
  }, MONITOR_METRICS_CACHE_WRITE_DELAY);
}
