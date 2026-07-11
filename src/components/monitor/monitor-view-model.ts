import type { ConnectionGroup, ServerConnection } from '../connection/connection-types';
import type {
  ServerDiskInfo,
  ServerMetrics,
  ServerSwapInfo,
  ServerSystemInfo,
} from './monitor-api';
import type { MetricCollectionState } from './monitor-metrics-cache';
import type {
  FilterItem,
  Metric,
  MonitorServer,
  ScopeGroup,
  ServerStatus,
  SortKey,
  StatusFilter,
  SummaryItem,
} from './monitor-types';

export const statusFilterOptions: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'online', label: '在线' },
  { value: 'warning', label: '告警' },
  { value: 'offline', label: '离线' },
];

export const sortOptions: Array<{ value: SortKey; label: string }> = [
  { value: 'default', label: '默认排序' },
  { value: 'name', label: '按名称' },
  { value: 'cpu', label: 'CPU 高优先' },
  { value: 'memory', label: '内存高优先' },
  { value: 'disk', label: '磁盘高优先' },
];

const UNGROUPED_ID = '__ungrouped__';
const UNGROUPED_NAME = '独立服务器';
const DETAIL_VISIBLE_DISK_LIMIT = 6;
const preferredMountOrder = ['/', '/home', '/data', '/var', '/var/log', '/opt', '/boot', '/tmp'];

const emptySystemInfo: ServerSystemInfo = {
  os: '--',
  kernel: '--',
  arch: '--',
  cpuModel: '--',
  cpuCores: null,
  collector: 'Nocterm SSH Collector',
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

function isConnectionOnline(connection: ServerConnection) {
  return connection.status === 1;
}

function getServerStatus(
  connection: ServerConnection,
  collection?: MetricCollectionState
): ServerStatus {
  if (collection?.data && getMetricAlert(collection.data)) return 'warning';
  if (collection?.data) return 'online';
  if (isConnectionOnline(connection)) return 'online';
  if (collection?.error) return 'offline';
  return 'checking';
}

function getServerAlert(connection: ServerConnection, collection?: MetricCollectionState) {
  if (collection?.error) return `采集失败：${collection.error}`;
  if (collection?.collecting || isConnectionOnline(connection)) return '正在采集监控指标';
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

function getDiskMountPriority(mount: string) {
  const index = preferredMountOrder.indexOf(mount);
  return index === -1 ? preferredMountOrder.length : index;
}

export function getDiskMountLabel(disk: ServerDiskInfo) {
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

export function getVisibleDisks(disks: ServerDiskInfo[]) {
  return [...disks]
    .sort((a, b) => {
      const priorityDiff = getDiskMountPriority(a.mount) - getDiskMountPriority(b.mount);
      if (priorityDiff !== 0) return priorityDiff;
      return b.usage - a.usage;
    })
    .slice(0, DETAIL_VISIBLE_DISK_LIMIT);
}

export function formatCount(value: number | null) {
  return value === null ? '--' : value.toLocaleString('zh-Hans-CN');
}

export function formatStorage(kb: number | null) {
  if (kb === null) return '--';
  const gb = kb / 1024 / 1024;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${(kb / 1024).toFixed(0)} MB`;
}

export function formatSwapSummary(swap: ServerSwapInfo) {
  if (swap.totalKb === null || swap.usage === null || swap.usedKb === null) return '无 Swap';
  return `${swap.usage}% · ${formatStorage(swap.usedKb)} / ${formatStorage(swap.totalKb)}`;
}

export function toMonitorServer(
  connection: ServerConnection,
  collection?: MetricCollectionState
): MonitorServer {
  const status = getServerStatus(connection, collection);
  const lastSeen = collection?.data
    ? `采集于 ${new Date(collection.data.collectedAt).toLocaleTimeString()}`
    : collection?.error
      ? '采集失败'
      : isConnectionOnline(connection)
        ? '等待采集'
        : '未采集';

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
    alert: getServerAlert(connection, collection),
    lastSeen,
    metrics: getMetrics(collection?.data),
    metricsReady: Boolean(collection?.data),
    system: collection?.data?.system ?? emptySystemInfo,
    process: collection?.data?.process ?? { processes: null, threads: null },
    swap: collection?.data?.swap ?? { totalKb: null, usedKb: null, usage: null },
    disks: collection?.data?.disks ?? [],
  };
}

export function toScopeGroups(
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

export function buildSummaryItems(servers: MonitorServer[]): SummaryItem[] {
  const onlineCount = servers.filter(
    (server) =>
      server.status === 'online' || server.status === 'warning' || server.status === 'risk'
  ).length;
  const warningCount = servers.filter(
    (server) => server.status === 'warning' || server.status === 'risk'
  ).length;
  const offlineCount = servers.filter((server) => server.status === 'offline').length;
  const checkingCount = servers.filter((server) => server.status === 'checking').length;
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
      detail:
        checkingCount > 0
          ? `${checkingCount} 台检测中`
          : offlineCount > 0
            ? '当前未建立连接'
            : '暂无离线',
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

export function matchesStatusFilter(server: MonitorServer, filter: StatusFilter) {
  if (filter === 'all') return true;
  if (filter === 'warning') return server.status === 'warning' || server.status === 'risk';
  return server.status === filter;
}

function getStatusSortPriority(status: ServerStatus) {
  if (status === 'warning' || status === 'risk') return 0;
  if (status === 'checking') return 1;
  if (status === 'offline') return 2;
  return 3;
}

function getServerMetricValue(server: MonitorServer, label: string) {
  return server.metrics.find((metric) => metric.label === label)?.value ?? -1;
}

export function compareServers(a: MonitorServer, b: MonitorServer, sortKey: SortKey) {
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
