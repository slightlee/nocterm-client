import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useConnectionStore } from '../components/connection/connection-store';
import { getConnectionIconOption } from '../components/connection/connection-icons';
import {
  isConnectionReady,
  type ConnectionGroup,
  type ConnectionIcon,
  type ServerConnection,
} from '../components/connection/connection-types';
import {
  collectServerMetrics,
  isMonitorMetricsAvailable,
  type ServerMetrics,
  type ServerDiskInfo,
  type ServerProcessInfo,
  type ServerSystemInfo,
  type ServerSwapInfo,
} from '../components/monitor/monitor-api';
import {
  readMonitorScopeConfig,
  saveMonitorScopeConfig,
} from '../components/monitor/monitor-scope-api';
import { DEFAULT_MONITOR_SETTINGS } from '../shared/config/runtime-defaults';
import styles from './MonitorView.module.css';

type ServerStatus = 'online' | 'warning' | 'offline' | 'risk';
type StatusFilter = 'all' | 'online' | 'warning' | 'offline';
type SortKey = 'default' | 'name' | 'cpu' | 'memory' | 'disk';

interface Metric {
  label: string;
  value: number | null;
  suffix?: string;
  tone?: 'blue' | 'green' | 'orange' | 'red';
}

interface Server {
  id: string;
  name: string;
  host: string;
  env: string;
  icon?: ConnectionIcon | null;
  status: ServerStatus;
  load: string;
  sampleWindowSeconds: number | null;
  uptime: string;
  alert?: string;
  lastSeen?: string;
  metrics: Metric[];
  metricsReady: boolean;
  system: ServerSystemInfo;
  process: ServerProcessInfo;
  swap: ServerSwapInfo;
  disks: ServerDiskInfo[];
}

interface FilterItem {
  id: string;
  label: string;
  description: string;
  count?: number;
  tone: 'blue' | 'green' | 'orange' | 'red' | 'neutral';
}

interface ScopeServer {
  id: string;
  name: string;
  description: string;
  host: string;
  monitored: boolean;
}

interface ScopeGroup {
  id: string;
  name: string;
  description: string;
  tag: string;
  tone: FilterItem['tone'];
  servers: ScopeServer[];
}

interface SummaryItem {
  label: string;
  value: string;
  detail: string;
  tone: 'default' | 'warning' | 'danger';
}

type MonitorIconType =
  | FilterItem['tone']
  | 'search'
  | 'scope'
  | 'refresh'
  | 'database'
  | 'web'
  | 'test'
  | 'local';

interface MetricCollectionState {
  data?: ServerMetrics;
  error?: string;
  collecting?: boolean;
}

const statusFilterOptions: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'online', label: '在线' },
  { value: 'warning', label: '告警' },
  { value: 'offline', label: '离线' },
];

const sortOptions: Array<{ value: SortKey; label: string }> = [
  { value: 'default', label: '默认排序' },
  { value: 'name', label: '按名称' },
  { value: 'cpu', label: 'CPU 高优先' },
  { value: 'memory', label: '内存高优先' },
  { value: 'disk', label: '磁盘高优先' },
];

const UNGROUPED_ID = '__ungrouped__';
const UNGROUPED_NAME = '独立服务器';
const MONITOR_REFRESH_SECONDS = DEFAULT_MONITOR_SETTINGS.refreshSeconds;
const MONITOR_FAILURE_RETRY_SECONDS = DEFAULT_MONITOR_SETTINGS.failureRetrySeconds;
const MONITOR_COLLECT_CONCURRENCY = DEFAULT_MONITOR_SETTINGS.collectConcurrency;
const MONITOR_INITIAL_COLLECT_DELAY = DEFAULT_MONITOR_SETTINGS.initialCollectDelayMs;
const MONITOR_METRICS_CACHE_KEY = 'nocterm.monitor.metrics.v1';
const MONITOR_METRICS_CACHE_MAX_AGE = DEFAULT_MONITOR_SETTINGS.metricsCacheMaxAgeMs;
let metricsCacheWriteTimer: number | null = null;

function getLatestCollectedAt(collections: Record<string, MetricCollectionState>) {
  return Object.values(collections).reduce((latest, state) => {
    const collectedAt = state.data?.collectedAt ?? 0;
    return Math.max(latest, collectedAt);
  }, 0);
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

function getNextRefreshSecondsLeft(lastCollectedAt: number, lastFailedAt: number) {
  return Math.max(getRefreshSecondsLeft(lastCollectedAt), getRetrySecondsLeft(lastFailedAt));
}

const emptySystemInfo: ServerSystemInfo = {
  os: '--',
  kernel: '--',
  arch: '--',
  cpuModel: '--',
  cpuCores: null,
  collector: 'Nocterm SSH Collector',
};

function readMetricsCache(): Record<string, MetricCollectionState> {
  if (typeof window === 'undefined') return {};

  try {
    const raw = window.localStorage.getItem(MONITOR_METRICS_CACHE_KEY);
    if (!raw) return {};

    const parsed = JSON.parse(raw) as Record<string, ServerMetrics>;
    const now = Date.now();
    return Object.fromEntries(
      Object.entries(parsed)
        .filter(([, data]) => now - data.collectedAt <= MONITOR_METRICS_CACHE_MAX_AGE)
        .map(([connectionId, data]) => [connectionId, { data, collecting: false }])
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

function scheduleMetricsCacheWrite(collections: Record<string, MetricCollectionState>) {
  if (typeof window === 'undefined') return;
  if (metricsCacheWriteTimer !== null) {
    window.clearTimeout(metricsCacheWriteTimer);
  }

  metricsCacheWriteTimer = window.setTimeout(() => {
    metricsCacheWriteTimer = null;
    writeMetricsCache(collections);
  }, 120);
}

const statusMeta: Record<ServerStatus, { label: string; className: string; dotClassName: string }> =
  {
    online: { label: '在线', className: styles.statusOnline, dotClassName: styles.dotGreen },
    warning: { label: '警告', className: styles.statusWarning, dotClassName: styles.dotOrange },
    risk: { label: '高风险', className: styles.statusRisk, dotClassName: styles.dotRed },
    offline: { label: '离线', className: styles.statusOffline, dotClassName: styles.dotNeutral },
  };

function getGroupTone(index: number, name: string): FilterItem['tone'] {
  const lowerName = name.toLowerCase();
  if (lowerName.includes('prod') || name.includes('生产')) return 'red';
  if (lowerName.includes('test') || name.includes('测试')) return 'orange';
  if (lowerName.includes('local') || name.includes('本地')) return 'green';
  return (['blue', 'green', 'orange', 'red'] as const)[index % 4];
}

function getGroupTag(name: string, groupId: string) {
  const normalized = name.trim();
  if (!normalized) return groupId.slice(0, 5).toUpperCase();
  if (/^[A-Za-z0-9 _-]+$/.test(normalized)) {
    return normalized
      .split(/[\s_-]+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join('')
      .slice(0, 5)
      .toUpperCase();
  }
  return normalized.slice(0, 4);
}

function getServerStatus(collection?: MetricCollectionState): ServerStatus {
  if (!collection?.data) return 'offline';
  if (getMetricAlert(collection.data)) return 'warning';
  return 'online';
}

function getServerAlert(collection?: MetricCollectionState) {
  if (!collection?.data) return undefined;
  return getMetricAlert(collection.data);
}

function getPendingMetrics(): Metric[] {
  return [
    { label: 'CPU', value: null },
    { label: '内存', value: null },
    { label: '磁盘', value: null },
  ];
}

function getMetrics(metrics?: ServerMetrics): Metric[] {
  if (!metrics) return getPendingMetrics();
  return [
    { label: 'CPU', value: metrics.cpu, tone: metrics.cpu >= 80 ? 'orange' : 'blue' },
    { label: '内存', value: metrics.memory, tone: metrics.memory >= 85 ? 'orange' : 'blue' },
    { label: '磁盘', value: metrics.disk, tone: metrics.disk >= 90 ? 'red' : 'blue' },
  ];
}

function getMetricAlert(metrics: ServerMetrics) {
  const alerts: string[] = [];
  if (metrics.cpu >= 80) alerts.push(`CPU ${metrics.cpu}%`);
  if (metrics.memory >= 85) alerts.push(`内存 ${metrics.memory}%`);
  if (metrics.disk >= 90) alerts.push(`磁盘 ${metrics.disk}%`);
  if (alerts.length === 0) return undefined;
  return `指标超过阈值：${alerts.join('，')}`;
}

function formatUptime(days?: number) {
  if (days === undefined) return '--';
  if (days < 1) return `${Math.max(1, Math.round(days * 24))} 小时`;
  return `${Math.round(days)} 天`;
}

function formatLoad(load?: number) {
  return load === undefined ? '--' : load.toFixed(2);
}

const preferredMountOrder = ['/', '/home', '/data', '/var', '/var/log', '/opt', '/boot', '/tmp'];
const DETAIL_VISIBLE_DISK_LIMIT = 6;

function getDiskMountPriority(mount: string) {
  const index = preferredMountOrder.indexOf(mount);
  return index === -1 ? preferredMountOrder.length : index;
}

function getDiskMountLabel(disk: ServerDiskInfo) {
  return getMountLabel(disk.mount);
}

function getMountLabel(mount: string) {
  switch (mount) {
    case '/':
      return '根目录';
    case '/home':
      return '用户目录';
    case '/data':
      return '数据目录';
    case '/var':
      return '可变数据';
    case '/var/log':
      return '日志目录';
    case '/boot':
      return '启动分区';
    case '/opt':
      return '应用目录';
    case '/tmp':
      return '临时目录';
    default:
      return `挂载点 ${mount}`;
  }
}

function getVisibleDisks(disks: ServerDiskInfo[]) {
  return [...disks]
    .sort((a, b) => {
      const priorityDiff = getDiskMountPriority(a.mount) - getDiskMountPriority(b.mount);
      if (priorityDiff !== 0) return priorityDiff;
      return b.usage - a.usage;
    })
    .slice(0, DETAIL_VISIBLE_DISK_LIMIT);
}

function formatSwapSummary(swap: ServerSwapInfo) {
  if (swap.totalKb === null || swap.usage === null || swap.usedKb === null) return '无 Swap';
  return `${swap.usage}% · ${formatStorage(swap.usedKb)} / ${formatStorage(swap.totalKb)}`;
}

function toMonitorServer(connection: ServerConnection, collection?: MetricCollectionState): Server {
  const status = getServerStatus(collection);

  return {
    id: connection.connectionId,
    name: connection.connectionName,
    host: connection.host,
    env: connection.groupName ?? UNGROUPED_NAME,
    icon: connection.icon,
    status,
    load: formatLoad(collection?.data?.load),
    sampleWindowSeconds: collection?.data?.sampleWindowSeconds ?? null,
    uptime: formatUptime(collection?.data?.uptimeDays),
    alert: getServerAlert(collection),
    lastSeen: collection?.data
      ? `采集于 ${new Date(collection.data.collectedAt).toLocaleTimeString()}`
      : '未采集',
    metrics: getMetrics(collection?.data),
    metricsReady: Boolean(collection?.data),
    system: collection?.data?.system ?? emptySystemInfo,
    process: collection?.data?.process ?? { processes: null, threads: null },
    swap: collection?.data?.swap ?? { totalKb: null, usedKb: null, usage: null },
    disks: collection?.data?.disks ?? [],
  };
}

function toScopeGroups(
  connections: ServerConnection[],
  groups: ConnectionGroup[],
  selectedIds: string[]
): ScopeGroup[] {
  const selectedSet = new Set(selectedIds);
  const groupMap = new Map<string, ScopeGroup>();

  groups.forEach((group, index) => {
    groupMap.set(group.groupId, {
      id: group.groupId,
      name: group.groupName,
      description: '继承连接分组',
      tag: getGroupTag(group.groupName, group.groupId),
      tone: getGroupTone(index, group.groupName),
      servers: [],
    });
  });

  connections.forEach((connection) => {
    const groupId = connection.groupId ?? UNGROUPED_ID;
    if (!groupMap.has(groupId)) {
      groupMap.set(groupId, {
        id: groupId,
        name: connection.groupName ?? UNGROUPED_NAME,
        description: connection.groupId ? '继承连接分组' : '未归入连接分组',
        tag: connection.groupId ? getGroupTag(connection.groupName ?? groupId, groupId) : 'BUILD',
        tone: connection.groupId ? 'blue' : 'neutral',
        servers: [],
      });
    }

    groupMap.get(groupId)!.servers.push({
      id: connection.connectionId,
      name: connection.connectionName,
      description:
        connection.remark || `${connection.username}@${connection.host}:${connection.port}`,
      host: connection.host,
      monitored: selectedSet.has(connection.connectionId),
    });
  });

  return Array.from(groupMap.values())
    .map((group) => ({
      ...group,
      servers: group.servers.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN')),
    }))
    .filter((group) => group.servers.length > 0);
}

function buildSummaryItems(servers: Server[]): SummaryItem[] {
  const onlineCount = servers.filter((server) => server.status === 'online').length;
  const warningCount = servers.filter(
    (server) => server.status === 'warning' || server.status === 'risk'
  ).length;
  const offlineCount = servers.filter((server) => server.status === 'offline').length;
  const collectedLoads = servers
    .filter((server) => server.metricsReady)
    .map((server) => Number(server.load))
    .filter((load) => Number.isFinite(load));
  const averageLoad =
    collectedLoads.length > 0
      ? (collectedLoads.reduce((total, load) => total + load, 0) / collectedLoads.length).toFixed(2)
      : '--';
  const onlinePercent = servers.length === 0 ? 0 : Math.round((onlineCount / servers.length) * 100);

  return [
    {
      label: '在线服务器',
      value: String(onlineCount),
      detail: `共 ${servers.length} 台 · ${onlinePercent}% 在线`,
      tone: 'default',
    },
    {
      label: '告警中',
      value: String(warningCount),
      detail: warningCount > 0 ? '指标超过阈值' : '暂无指标告警',
      tone: 'warning',
    },
    {
      label: '离线',
      value: String(offlineCount),
      detail: offlineCount > 0 ? '当前未建立连接' : '暂无离线',
      tone: 'default',
    },
    {
      label: '平均负载',
      value: averageLoad,
      detail: collectedLoads.length > 0 ? `已采集 ${collectedLoads.length} 台` : '暂无采集数据',
      tone: 'default',
    },
  ];
}

function matchesStatusFilter(server: Server, filter: StatusFilter) {
  if (filter === 'all') return true;
  if (filter === 'warning') return server.status === 'warning' || server.status === 'risk';
  return server.status === filter;
}

function getStatusSortPriority(status: ServerStatus) {
  if (status === 'warning' || status === 'risk') return 0;
  if (status === 'offline') return 1;
  return 2;
}

function getServerMetricValue(server: Server, label: string) {
  return server.metrics.find((metric) => metric.label === label)?.value ?? -1;
}

function compareServers(a: Server, b: Server, sortKey: SortKey) {
  if (sortKey === 'name') {
    return a.name.localeCompare(b.name, 'zh-Hans-CN');
  }

  if (sortKey === 'cpu' || sortKey === 'memory' || sortKey === 'disk') {
    const metricLabel = sortKey === 'cpu' ? 'CPU' : sortKey === 'memory' ? '内存' : '磁盘';
    const metricDiff = getServerMetricValue(b, metricLabel) - getServerMetricValue(a, metricLabel);
    if (metricDiff !== 0) return metricDiff;
  }

  const statusDiff = getStatusSortPriority(a.status) - getStatusSortPriority(b.status);
  if (statusDiff !== 0) return statusDiff;
  return a.name.localeCompare(b.name, 'zh-Hans-CN');
}

function Icon({ type }: { type: MonitorIconType }) {
  const common = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  if (type === 'search') {
    return (
      <svg {...common}>
        <circle cx="11" cy="11" r="7" />
        <path d="m16 16 4 4" />
      </svg>
    );
  }

  if (type === 'scope') {
    return (
      <svg {...common}>
        <path d="M4 7h16" />
        <path d="M8 12h8" />
        <path d="M11 17h2" />
      </svg>
    );
  }

  if (type === 'refresh') {
    return (
      <svg {...common}>
        <path d="M20 12a8 8 0 1 1-2.35-5.65" />
        <path d="M20 4v6h-6" />
      </svg>
    );
  }

  if (type === 'database') {
    return (
      <svg {...common}>
        <ellipse cx="12" cy="6" rx="7" ry="3" />
        <path d="M5 6v12c0 1.66 3.13 3 7 3s7-1.34 7-3V6" />
        <path d="M5 12c0 1.66 3.13 3 7 3s7-1.34 7-3" />
      </svg>
    );
  }

  if (type === 'web' || type === 'red') {
    return (
      <svg {...common}>
        <path d="M8 3h8v18H8z" />
        <path d="M11 7h2" />
        <path d="M11 11h2" />
        <path d="M11 15h2" />
      </svg>
    );
  }

  if (type === 'green' || type === 'local') {
    return (
      <svg {...common}>
        <path d="M4 5h16v11H4z" />
        <path d="M9 21h6" />
        <path d="M12 16v5" />
      </svg>
    );
  }

  if (type === 'orange' || type === 'test') {
    return (
      <svg {...common}>
        <path d="M12 3 2.8 19h18.4z" />
        <path d="M12 9v4" />
        <path d="M12 17h.01" />
      </svg>
    );
  }

  return (
    <svg {...common}>
      <rect x="7" y="4" width="10" height="16" rx="2" />
    </svg>
  );
}

function StatusDot({ className }: { className: string }) {
  return <span className={`${styles.statusDot} ${className}`} />;
}

function formatMetricDisplay(metric: Metric) {
  if (metric.value === null) return '--';
  if (metric.suffix !== undefined) return `${metric.value}${metric.suffix}`;
  return `${metric.value}%`;
}

function getMetricWidth(metric: Metric) {
  if (metric.value === null) return 0;
  if (metric.label === '负载') return Math.min(100, Math.max(8, metric.value * 25));
  return Math.min(100, Math.max(8, metric.value));
}

function MetricBar({ metric, offline }: { metric: Metric; offline: boolean }) {
  const tone = metric.tone ?? 'blue';
  const width = getMetricWidth(metric);
  const displayValue = formatMetricDisplay(metric);

  return (
    <div className={`${styles.metric} ${offline ? styles.metricOffline : ''}`}>
      <div className={styles.metricHeader}>
        <span>{metric.label}</span>
        <b>{displayValue}</b>
      </div>
      <span className={styles.metricTrack}>
        <span
          className={`${styles.metricFill} ${styles[`bar${capitalize(tone)}`]}`}
          style={{ width: `${width}%` }}
        />
      </span>
    </div>
  );
}

function ServerCard({
  server,
  selected,
  onSelect,
  onDetails,
}: {
  server: Server;
  selected: boolean;
  onSelect: () => void;
  onDetails: () => void;
}) {
  const meta = statusMeta[server.status];
  const iconOption = getConnectionIconOption(server.icon);
  const isOffline = server.status === 'offline';

  return (
    <article
      className={`${styles.serverCard} ${styles[`card${capitalize(server.status)}`]} ${selected ? styles.serverCardSelected : ''} ${isOffline ? styles.serverCardOffline : ''}`}
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect();
        }
      }}
    >
      <header className={styles.serverHeader}>
        <span className={`${styles.serverIcon} ${styles[`tone${capitalize(iconOption.color)}`]}`}>
          {iconOption.icon}
        </span>
        <span className={styles.serverTitle}>
          <span>{server.name}</span>
          <small>{server.host}</small>
        </span>
        <span className={`${styles.statusBadge} ${meta.className}`}>
          <StatusDot className={meta.dotClassName} />
          {meta.label}
        </span>
        <button
          className={styles.cardDetailButton}
          type="button"
          aria-label="查看服务器详情"
          title="查看详情"
          onClick={(event) => {
            event.stopPropagation();
            onDetails();
          }}
        >
          <svg viewBox="0 0 24 24">
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>
      </header>

      <div className={styles.metricGrid}>
        {server.metrics.map((metric) => (
          <MetricBar key={metric.label} metric={metric} offline={isOffline} />
        ))}
      </div>

      {server.alert && <p className={styles.alertBox}>{server.alert}</p>}

      <footer className={styles.serverFooter}>
        <span>{isOffline ? server.lastSeen : `运行 ${server.uptime} · ${server.lastSeen}`}</span>
      </footer>
    </article>
  );
}

function DetailRow({ label, value }: { label: string; value?: string }) {
  return (
    <div className={styles.detailRow}>
      <span>{label}</span>
      <b>{value || '--'}</b>
    </div>
  );
}

function FilterMenu<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const selectedOption = options.find((option) => option.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={styles.filterMenu}>
      <button
        className={styles.filterMenuButton}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span>{label}</span>
        <b>{selectedOption.label}</b>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m7 10 5 5 5-5" />
        </svg>
      </button>

      {open && (
        <div className={styles.filterMenuPanel} role="menu">
          {options.map((option) => {
            const selected = option.value === value;
            return (
              <button
                key={option.value}
                className={`${styles.filterMenuItem} ${selected ? styles.filterMenuItemActive : ''}`}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
              >
                <span>{option.label}</span>
                {selected && (
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m5 12 4 4L19 6" />
                  </svg>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function RefreshCountdown({
  lastCollectedAt,
  lastFailedAt,
  refreshing,
  onDue,
}: {
  lastCollectedAt: number;
  lastFailedAt: number;
  refreshing: boolean;
  onDue: () => void;
}) {
  const [secondsLeft, setSecondsLeft] = useState(() =>
    getNextRefreshSecondsLeft(lastCollectedAt, lastFailedAt)
  );
  const onDueRef = useRef(onDue);

  useEffect(() => {
    onDueRef.current = onDue;
  }, [onDue]);

  useEffect(() => {
    const tick = () => {
      const nextSecondsLeft = getNextRefreshSecondsLeft(lastCollectedAt, lastFailedAt);
      setSecondsLeft((current) => (current === nextSecondsLeft ? current : nextSecondsLeft));

      if (!refreshing && nextSecondsLeft <= 0) {
        void onDueRef.current();
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [lastCollectedAt, lastFailedAt, refreshing]);

  if (refreshing) return <b>刷新中</b>;

  return (
    <>
      <b>{secondsLeft}s</b>
      <span>后刷新</span>
    </>
  );
}

function formatCount(value: number | null) {
  return value === null ? '--' : String(value);
}

function formatStorage(kb: number | null) {
  if (kb === null) return '--';
  const gb = kb / 1024 / 1024;
  if (gb >= 1) return `${gb.toFixed(gb >= 10 ? 0 : 1)} GB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 0 : 1)} MB`;
}

function ServerDetailView({ server, onBack }: { server: Server; onBack: () => void }) {
  const meta = statusMeta[server.status];
  const visibleDisks = getVisibleDisks(server.disks);

  return (
    <div className={styles.detailPage}>
      <header className={styles.detailPageHead}>
        <button className={styles.backButton} type="button" onClick={onBack}>
          <svg viewBox="0 0 24 24">
            <path d="M15 18l-6-6 6-6" />
          </svg>
          返回总览
        </button>
        <div className={styles.detailIdentity}>
          <span className={`${styles.statusBadge} ${meta.className}`}>
            <StatusDot className={meta.dotClassName} />
            {meta.label}
          </span>
          <p>{server.host}</p>
        </div>
      </header>

      <div className={styles.detailContent}>
        <div className={styles.detailGrid}>
          <section className={styles.detailSection}>
            <div className={styles.detailSectionHead}>
              <h3>系统信息</h3>
            </div>
            <div className={styles.detailRows}>
              <DetailRow label="操作系统" value={server.metricsReady ? server.system.os : '--'} />
              <DetailRow label="内核" value={server.metricsReady ? server.system.kernel : '--'} />
              <DetailRow label="架构" value={server.metricsReady ? server.system.arch : '--'} />
              <DetailRow
                label="CPU 型号"
                value={server.metricsReady ? server.system.cpuModel : '--'}
              />
              <DetailRow
                label="逻辑 CPU"
                value={server.metricsReady ? formatCount(server.system.cpuCores) : '--'}
              />
              <DetailRow
                label="进程 / 线程"
                value={
                  server.metricsReady
                    ? `${formatCount(server.process.processes)} / ${formatCount(server.process.threads)}`
                    : '--'
                }
              />
              <DetailRow
                label="Swap"
                value={server.metricsReady ? formatSwapSummary(server.swap) : '--'}
              />
            </div>
          </section>

          <section className={styles.detailSection}>
            <div className={styles.detailSectionHead}>
              <h3>常用挂载点</h3>
              <span>{server.metricsReady ? `${visibleDisks.length} 个挂载点` : '暂无数据'}</span>
            </div>
            <div className={styles.detailTable}>
              {!server.metricsReady || visibleDisks.length === 0 ? (
                <div className={styles.detailEmpty}>暂无磁盘明细</div>
              ) : (
                visibleDisks.map((disk) => (
                  <div key={`${disk.filesystem}-${disk.mount}`} className={styles.detailTableRow}>
                    <span>{getDiskMountLabel(disk)}</span>
                    <b>{disk.usage}%</b>
                    <small>
                      {disk.mount} · {disk.fsType} · {formatStorage(disk.usedKb)} /{' '}
                      {formatStorage(disk.sizeKb)}
                      {disk.inodeUsage !== null ? ` · inode ${disk.inodeUsage}%` : ''}
                    </small>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>

        {server.alert && (
          <section className={styles.detailSection}>
            <div className={styles.detailSectionHead}>
              <h3>告警</h3>
              <span>存在异常</span>
            </div>
            <p className={styles.alertBox}>{server.alert}</p>
          </section>
        )}
      </div>
    </div>
  );
}

function capitalize(value: string) {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

function MonitorScopeModal({
  open,
  scopeGroups,
  selectedIds,
  onClose,
  onSave,
}: {
  open: boolean;
  scopeGroups: ScopeGroup[];
  selectedIds: string[];
  onClose: () => void;
  onSave: (selectedIds: string[]) => Promise<void> | void;
}) {
  const [draftIds, setDraftIds] = useState(selectedIds);
  const [expandedGroupIds, setExpandedGroupIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open) return;
    setDraftIds(selectedIds);
    setExpandedGroupIds(new Set(scopeGroups.map((group) => group.id)));
  }, [open, scopeGroups, selectedIds]);

  const selectedSet = new Set(draftIds);
  const monitoredCount = draftIds.length;
  const totalCount = scopeGroups.reduce((total, group) => total + group.servers.length, 0);
  const allServerIds = scopeGroups.flatMap((group) => group.servers.map((server) => server.id));
  const allSelected = totalCount > 0 && monitoredCount === totalCount;

  const toggleServer = (serverId: string) => {
    setDraftIds((current) =>
      current.includes(serverId) ? current.filter((id) => id !== serverId) : [...current, serverId]
    );
  };

  const toggleGroup = (group: ScopeGroup) => {
    const groupServerIds = group.servers.map((server) => server.id);
    const groupAllSelected = groupServerIds.every((serverId) => selectedSet.has(serverId));

    setDraftIds((current) => {
      if (groupAllSelected) {
        return current.filter((serverId) => !groupServerIds.includes(serverId));
      }

      return Array.from(new Set([...current, ...groupServerIds]));
    });
  };

  const selectAllServers = () => {
    setDraftIds(allServerIds);
  };

  const clearAllServers = () => {
    setDraftIds([]);
  };

  const toggleGroupExpanded = (groupId: string) => {
    setExpandedGroupIds((current) => {
      const next = new Set(current);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) onClose();
  };

  const handleSave = async () => {
    await onSave(draftIds);
    onClose();
  };

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.scopeOverlay} />
        <Dialog.Content className={styles.scopeModal}>
          <header className={styles.scopeModalHead}>
            <div>
              <Dialog.Title className={styles.scopeTitle}>管理监控范围</Dialog.Title>
              <Dialog.Description className={styles.scopeDescription}>
                从已添加的服务器中选择要进入监控视图的对象。
              </Dialog.Description>
            </div>
            <Dialog.Close className={styles.scopeClose} title="关闭">
              <svg viewBox="0 0 24 24">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </Dialog.Close>
          </header>

          <div className={styles.scopeBody}>
            <div className={styles.scopeActionsRow}>
              <span className={styles.scopeActionsHint}>已添加服务器</span>
              <div className={styles.scopeToolbarActions}>
                <button
                  className={styles.scopeToolbarButton}
                  type="button"
                  onClick={selectAllServers}
                  disabled={allSelected || totalCount === 0}
                >
                  全选
                </button>
                <button
                  className={styles.scopeToolbarButton}
                  type="button"
                  onClick={clearAllServers}
                  disabled={monitoredCount === 0}
                >
                  清空
                </button>
              </div>
            </div>

            <div className={styles.scopeList}>
              {scopeGroups.length === 0 && (
                <div className={styles.scopeEmpty}>
                  暂无已添加服务器，请先在连接页新增服务器连接。
                </div>
              )}

              {scopeGroups.map((group) => {
                const groupServerIds = group.servers.map((server) => server.id);
                const groupSelectedCount = groupServerIds.filter((serverId) =>
                  selectedSet.has(serverId)
                ).length;
                const groupChecked = groupSelectedCount === group.servers.length;
                const groupExpanded = expandedGroupIds.has(group.id);

                return (
                  <div key={group.id} className={styles.scopeGroup}>
                    <div className={styles.scopeGroupRow}>
                      <button
                        className={styles.scopeExpandButton}
                        type="button"
                        aria-label={groupExpanded ? '折叠分组' : '展开分组'}
                        onClick={() => toggleGroupExpanded(group.id)}
                      >
                        <svg
                          className={groupExpanded ? styles.scopeExpandOpen : ''}
                          viewBox="0 0 24 24"
                        >
                          <path d="m9 6 6 6-6 6" />
                        </svg>
                      </button>
                      <span
                        className={`${styles.scopeCheckbox} ${groupChecked ? styles.scopeCheckboxChecked : ''}`}
                        role="checkbox"
                        aria-checked={groupChecked}
                        tabIndex={0}
                        onClick={() => toggleGroup(group)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            toggleGroup(group);
                          }
                        }}
                      >
                        {groupChecked && (
                          <svg viewBox="0 0 24 24">
                            <path d="m5 12 4 4L19 6" />
                          </svg>
                        )}
                      </span>
                      <span className={styles.scopeNameBlock}>
                        <strong>{group.name}</strong>
                        <small>
                          {groupSelectedCount}/{group.servers.length} 已监控
                        </small>
                      </span>
                    </div>

                    {groupExpanded && (
                      <div className={styles.scopeServerList}>
                        {group.servers.map((server) => {
                          const checked = selectedSet.has(server.id);

                          return (
                            <button
                              key={server.id}
                              className={styles.scopeServerRow}
                              type="button"
                              onClick={() => toggleServer(server.id)}
                            >
                              <span
                                className={`${styles.scopeCheckbox} ${checked ? styles.scopeCheckboxChecked : ''}`}
                              >
                                {checked && (
                                  <svg viewBox="0 0 24 24">
                                    <path d="m5 12 4 4L19 6" />
                                  </svg>
                                )}
                              </span>
                              <span className={styles.scopeNameBlock}>
                                <strong>{server.name}</strong>
                                <small>
                                  <code>{server.host}</code>
                                </small>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <footer className={styles.scopeFoot}>
            <span>
              已选择 {monitoredCount}/{totalCount} 台服务器
            </span>
            <div>
              <Dialog.Close className={styles.scopeGhost}>取消</Dialog.Close>
              <button
                className={styles.scopePrimary}
                type="button"
                onClick={() => void handleSave()}
              >
                保存
              </button>
            </div>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function MonitorView() {
  const { connections, groups, loading, loadError, loadConnections } = useConnectionStore();
  const initialMetricCollections = useMemo(() => readMetricsCache(), []);
  const [scopeModalOpen, setScopeModalOpen] = useState(false);
  const [scopeSelection, setScopeSelection] = useState<string[]>([]);
  const [scopeInitialized, setScopeInitialized] = useState(false);
  const [scopeConfigLoaded, setScopeConfigLoaded] = useState(false);
  const [persistedScopeSelection, setPersistedScopeSelection] = useState<string[] | null>(null);
  const [metricCollections, setMetricCollections] =
    useState<Record<string, MetricCollectionState>>(initialMetricCollections);
  const [lastCollectedAt, setLastCollectedAt] = useState(() =>
    getLatestCollectedAt(initialMetricCollections)
  );
  const [lastFailedAt, setLastFailedAt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedServerId, setSelectedServerId] = useState<string | null>(null);
  const [detailServerId, setDetailServerId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [groupFilter, setGroupFilter] = useState('all');
  const [sortKey, setSortKey] = useState<SortKey>('default');
  const previousConnectionIdsRef = useRef<string[] | null>(null);
  const collectingRef = useRef(false);
  const initialCollectTimerRef = useRef<number | null>(null);

  useEffect(() => {
    void loadConnections();
  }, [loadConnections]);

  useEffect(() => {
    let cancelled = false;

    readMonitorScopeConfig()
      .then((config) => {
        if (cancelled) return;
        setPersistedScopeSelection(config?.selectedConnectionIds ?? null);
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
        return connectionIds;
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
    void saveMonitorScopeConfig(scopeSelection);
  }, [loading, scopeConfigLoaded, scopeInitialized, scopeSelection]);

  const handleScopeSave = useCallback(async (selectedIds: string[]) => {
    setScopeSelection(selectedIds);
    await saveMonitorScopeConfig(selectedIds);
  }, []);

  const scopeGroups = useMemo(
    () => toScopeGroups(connections, groups, scopeSelection),
    [connections, groups, scopeSelection]
  );
  const collectableConnections = useMemo(
    () =>
      connections.filter(
        (connection) =>
          scopeSelection.includes(connection.connectionId) && isConnectionReady(connection)
      ),
    [connections, scopeSelection]
  );

  const runCollection = useCallback(async () => {
    if (collectingRef.current) return;

    collectingRef.current = true;
    setRefreshing(true);
    let hasSuccessfulResult = false;

    try {
      if (!isMonitorMetricsAvailable() || collectableConnections.length === 0) return;

      setMetricCollections((current) => {
        const next = { ...current };
        for (const connection of collectableConnections) {
          const connectionId = connection.connectionId;
          next[connectionId] = { ...next[connectionId], collecting: true };
        }
        return next;
      });

      for (
        let index = 0;
        index < collectableConnections.length;
        index += MONITOR_COLLECT_CONCURRENCY
      ) {
        const batch = collectableConnections.slice(index, index + MONITOR_COLLECT_CONCURRENCY);
        const results = await Promise.all(
          batch.map(async (connection) => {
            const connectionId = connection.connectionId;
            try {
              const data = await collectServerMetrics(connectionId);
              return { connectionId, data };
            } catch (error) {
              return { connectionId, error: (error as Error).message };
            }
          })
        );
        hasSuccessfulResult ||= results.some((result) => 'data' in result);

        setMetricCollections((current) => {
          const next = {
            ...current,
            ...Object.fromEntries(
              results.map((result) => [
                result.connectionId,
                'data' in result
                  ? { data: result.data, collecting: false }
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
      }
    } finally {
      if (!hasSuccessfulResult) {
        setLastFailedAt(Date.now());
      } else {
        setLastFailedAt(0);
      }
      collectingRef.current = false;
      setRefreshing(false);
    }
  }, [collectableConnections]);

  useEffect(() => {
    if (!scopeInitialized || collectableConnections.length === 0) return;
    if (getNextRefreshSecondsLeft(lastCollectedAt, lastFailedAt) > 0) return;

    if (initialCollectTimerRef.current !== null) {
      window.clearTimeout(initialCollectTimerRef.current);
    }

    initialCollectTimerRef.current = window.setTimeout(() => {
      initialCollectTimerRef.current = null;
      void runCollection();
    }, MONITOR_INITIAL_COLLECT_DELAY);

    return () => {
      if (initialCollectTimerRef.current !== null) {
        window.clearTimeout(initialCollectTimerRef.current);
        initialCollectTimerRef.current = null;
      }
    };
  }, [
    collectableConnections.length,
    lastCollectedAt,
    lastFailedAt,
    runCollection,
    scopeInitialized,
  ]);

  const servers = useMemo(
    () =>
      connections
        .filter((connection) => scopeSelection.includes(connection.connectionId))
        .map((connection) =>
          toMonitorServer(connection, metricCollections[connection.connectionId])
        ),
    [connections, metricCollections, scopeSelection]
  );
  const summaryItems = useMemo(() => buildSummaryItems(servers), [servers]);
  const groupFilterOptions = useMemo(
    () =>
      Array.from(new Set(servers.map((server) => server.env)))
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN')),
    [servers]
  );
  const groupMenuOptions = useMemo(
    () => [
      { value: 'all', label: '全部分组' },
      ...groupFilterOptions.map((groupName) => ({ value: groupName, label: groupName })),
    ],
    [groupFilterOptions]
  );
  const filteredServers = useMemo(
    () =>
      servers
        .filter((server) => matchesStatusFilter(server, statusFilter))
        .filter((server) => groupFilter === 'all' || server.env === groupFilter)
        .sort((a, b) => compareServers(a, b, sortKey)),
    [groupFilter, servers, sortKey, statusFilter]
  );
  const selectedServer = useMemo(
    () => servers.find((server) => server.id === selectedServerId),
    [selectedServerId, servers]
  );
  const detailServer = useMemo(
    () => servers.find((server) => server.id === detailServerId),
    [detailServerId, servers]
  );

  useEffect(() => {
    if (selectedServerId && !selectedServer) {
      setSelectedServerId(null);
    }
    if (detailServerId && !detailServer) {
      setDetailServerId(null);
    }
  }, [detailServer, detailServerId, selectedServer, selectedServerId]);

  useEffect(() => {
    if (groupFilter !== 'all' && !groupFilterOptions.includes(groupFilter)) {
      setGroupFilter('all');
    }
  }, [groupFilter, groupFilterOptions]);

  const onlineCount = servers.filter((server) => server.status === 'online').length;
  const warningCount = servers.filter(
    (server) => server.status === 'warning' || server.status === 'risk'
  ).length;
  const offlineCount = servers.filter((server) => server.status === 'offline').length;

  return (
    <main className={styles.monitorView}>
      <section className={styles.content}>
        <header className={styles.topHeader}>
          <div className={styles.titleGroup}>
            <h1>服务器监控</h1>
            <span className={styles.headerMeta}>
              <b>{servers.length}</b> 台服务器
            </span>
            <span className={styles.headerMeta}>
              <StatusDot className={styles.dotGreen} />
              <b>{onlineCount}</b> 在线
            </span>
            <span className={styles.headerMeta}>
              <StatusDot className={styles.dotOrange} />
              <b>{warningCount}</b> 告警
            </span>
            <span className={styles.headerMeta}>
              <StatusDot className={styles.dotNeutral} />
              <b>{offlineCount}</b> 离线
            </span>
          </div>

          <div className={styles.refreshInfo}>
            <button
              className={styles.scopeButton}
              type="button"
              onClick={() => setScopeModalOpen(true)}
            >
              <Icon type="scope" />
              管理监控范围
            </button>
            <StatusDot className={styles.dotGreen} />
            <RefreshCountdown
              lastCollectedAt={lastCollectedAt}
              lastFailedAt={lastFailedAt}
              refreshing={refreshing}
              onDue={runCollection}
            />
            <button
              title="刷新监控数据"
              aria-label="刷新监控数据"
              disabled={refreshing}
              onClick={() => void runCollection()}
            >
              <Icon type="refresh" />
            </button>
          </div>
        </header>

        <div className={styles.contentScrollArea}>
          {detailServer ? (
            <ServerDetailView server={detailServer} onBack={() => setDetailServerId(null)} />
          ) : (
            <>
              <div className={styles.summaryGrid}>
                {summaryItems.map((item) => (
                  <article
                    key={item.label}
                    className={`${styles.summaryCard} ${styles[item.tone]}`}
                  >
                    <span>{item.label}</span>
                    <strong>{item.value}</strong>
                    <small>{item.detail}</small>
                  </article>
                ))}
              </div>

              {servers.length > 0 && (
                <div className={styles.filterToolbar}>
                  <div className={styles.filterSegment} aria-label="按状态筛选">
                    {statusFilterOptions.map((option) => (
                      <button
                        key={option.value}
                        className={`${styles.filterSegmentButton} ${
                          statusFilter === option.value ? styles.filterSegmentButtonActive : ''
                        }`}
                        type="button"
                        onClick={() => setStatusFilter(option.value)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>

                  <div className={styles.filterControls}>
                    <FilterMenu
                      label="分组"
                      value={groupFilter}
                      options={groupMenuOptions}
                      onChange={setGroupFilter}
                    />
                    <FilterMenu
                      label="排序"
                      value={sortKey}
                      options={sortOptions}
                      onChange={setSortKey}
                    />
                  </div>

                  <span className={styles.filterResultCount}>
                    显示 {filteredServers.length}/{servers.length} 台
                  </span>
                </div>
              )}

              <div className={styles.serverGrid}>
                {loading && servers.length === 0 && (
                  <div className={styles.monitorEmpty}>正在加载连接数据...</div>
                )}
                {!loading && loadError && <div className={styles.monitorEmpty}>{loadError}</div>}
                {!loading && !loadError && servers.length === 0 && (
                  <div className={styles.monitorEmpty}>
                    暂无监控服务器，请先在连接页新增连接或在管理监控范围中选择服务器。
                  </div>
                )}
                {!loading && !loadError && servers.length > 0 && filteredServers.length === 0 && (
                  <div className={styles.monitorEmpty}>当前筛选条件下没有服务器。</div>
                )}
                {filteredServers.map((server) => (
                  <ServerCard
                    key={server.id}
                    server={server}
                    selected={server.id === selectedServerId}
                    onSelect={() => setSelectedServerId(server.id)}
                    onDetails={() => {
                      setSelectedServerId(server.id);
                      setDetailServerId(server.id);
                    }}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </section>

      <MonitorScopeModal
        open={scopeModalOpen}
        scopeGroups={scopeGroups}
        selectedIds={scopeSelection}
        onClose={() => setScopeModalOpen(false)}
        onSave={handleScopeSave}
      />
    </main>
  );
}

export default MonitorView;
