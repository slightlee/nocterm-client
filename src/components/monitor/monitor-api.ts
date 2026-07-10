import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../../shared/utils/tauri-runtime';

interface ServerMetricsSnapshot {
  connectionId: string;
  collectedAt: number;
  raw: string;
}

export interface ServerMetrics {
  connectionId: string;
  collectedAt: number;
  cpu: number;
  ioWait: number | null;
  sampleWindowSeconds: number;
  memory: number;
  disk: number;
  load: number;
  loadPerCore: number | null;
  uptimeDays: number;
  network: ServerNetworkRate | null;
  system: ServerSystemInfo;
  process: ServerProcessInfo;
  swap: ServerSwapInfo;
  disks: ServerDiskInfo[];
  networks: ServerNetworkInfo[];
}

interface CpuSample {
  idle: number;
  ioWait: number;
  total: number;
}

export interface ServerSystemInfo {
  os: string;
  kernel: string;
  arch: string;
  cpuModel: string;
  cpuCores: number | null;
  collector: string;
}

export interface ServerProcessInfo {
  processes: number | null;
  threads: number | null;
}

export interface ServerSwapInfo {
  totalKb: number | null;
  usedKb: number | null;
  usage: number | null;
}

export interface ServerDiskInfo {
  filesystem: string;
  fsType: string;
  mount: string;
  sizeKb: number;
  usedKb: number;
  usage: number;
  inodeUsage: number | null;
}

export interface ServerNetworkInfo {
  name: string;
  rxBytesPerSecond: number | null;
  txBytesPerSecond: number | null;
  rxErrors: number;
  txErrors: number;
  rxDropped: number;
  txDropped: number;
}

export interface ServerNetworkRate {
  rxBytesPerSecond: number;
  txBytesPerSecond: number;
}

export function isMonitorMetricsAvailable(): boolean {
  return isTauriRuntime();
}

export async function collectServerMetrics(connectionId: string): Promise<ServerMetrics> {
  const snapshot = await invoke<ServerMetricsSnapshot>('collect_server_metrics', { connectionId });
  return parseServerMetricsSnapshot(snapshot);
}

function parseServerMetricsSnapshot(snapshot: ServerMetricsSnapshot): ServerMetrics {
  const sections = splitSections(snapshot.raw);
  const cpu1 = parseCpuSample(firstLine(sections.get('CPU1')));
  const cpu3 = parseCpuSample(firstLine(sections.get('CPU3')) || firstLine(sections.get('CPU2')));
  const memoryInfo = parseMemoryInfo(sectionText(sections.get('MEM')));
  const disk = parseDiskUsage(sectionText(sections.get('DISK')));
  const load = parseLoad(firstLine(sections.get('LOAD')));
  const uptimeDays = parseUptimeDays(firstLine(sections.get('UPTIME')));
  const sampleWindowSeconds = 2;
  const networks = parseNetworkInterfaces(
    sectionText(sections.get('NET2') ?? sections.get('NET')),
    sectionText(sections.get('NET1')),
    sampleWindowSeconds
  );
  const cpuUsage = parseCpuUsage(cpu1, cpu3);
  const system = parseSystemInfo(
    sectionText(sections.get('OS')),
    firstLine(sections.get('UNAME')),
    sectionText(sections.get('CPUINFO'))
  );
  const networkRate = summarizeNetworkRate(networks);

  return {
    connectionId: snapshot.connectionId,
    collectedAt: snapshot.collectedAt,
    cpu: cpuUsage.cpu,
    ioWait: cpuUsage.ioWait,
    sampleWindowSeconds,
    memory: memoryInfo.usage,
    disk,
    load,
    loadPerCore: system.cpuCores && system.cpuCores > 0 ? round(load / system.cpuCores, 2) : null,
    uptimeDays,
    network: networkRate,
    system,
    process: parseProcessInfo(sectionText(sections.get('PROC'))),
    swap: memoryInfo.swap,
    disks: parseDiskDetails(
      sectionText(sections.get('DISKALL')),
      sectionText(sections.get('INODE'))
    ),
    networks,
  };
}

function splitSections(raw: string) {
  const sections = new Map<string, string[]>();
  let currentKey = '';

  for (const line of raw.split(/\r?\n/)) {
    const marker = line.match(/^__NOCTERM_([A-Z0-9]+)__$/);
    if (marker) {
      currentKey = marker[1];
      sections.set(currentKey, []);
      continue;
    }

    if (currentKey) {
      sections.get(currentKey)!.push(line);
    }
  }

  return sections;
}

function firstLine(lines?: string[]) {
  return lines?.find((line) => line.trim()) ?? '';
}

function sectionText(lines?: string[]) {
  return lines?.join('\n') ?? '';
}

function parseCpuSample(line: string): CpuSample {
  const values = line.trim().split(/\s+/).slice(1).map(Number);
  if (values.length < 4 || values.some((value) => Number.isNaN(value))) {
    throw new Error('CPU 指标格式不正确');
  }

  const idle = values[3] + (values[4] ?? 0);
  const ioWait = values[4] ?? 0;
  const total = values.reduce((sum, value) => sum + value, 0);
  return { idle, ioWait, total };
}

function parseCpuUsage(previous: CpuSample, current: CpuSample) {
  const idleDelta = current.idle - previous.idle;
  const totalDelta = current.total - previous.total;
  const ioWaitDelta = current.ioWait - previous.ioWait;
  if (totalDelta <= 0) return { cpu: 0, ioWait: null };
  return {
    cpu: clampPercent(((totalDelta - idleDelta) / totalDelta) * 100),
    ioWait: clampPercent((ioWaitDelta / totalDelta) * 100),
  };
}

function parseMemoryInfo(raw: string) {
  const values = new Map<string, number>();
  for (const line of raw.split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z_()]+):\s+(\d+)/);
    if (match) values.set(match[1], Number(match[2]));
  }

  const total = values.get('MemTotal') ?? 0;
  const available = values.get('MemAvailable') ?? values.get('MemFree') ?? 0;
  if (total <= 0) throw new Error('内存指标格式不正确');
  const swapTotal = values.get('SwapTotal') ?? 0;
  const swapFree = values.get('SwapFree') ?? 0;
  const swapUsed = Math.max(0, swapTotal - swapFree);

  return {
    usage: clampPercent(((total - available) / total) * 100),
    swap: {
      totalKb: swapTotal > 0 ? swapTotal : null,
      usedKb: swapTotal > 0 ? swapUsed : null,
      usage: swapTotal > 0 ? clampPercent((swapUsed / swapTotal) * 100) : null,
    },
  };
}

function parseDiskUsage(raw: string) {
  const rows = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const rootRow = rows.find((line) => line.endsWith(' /'));
  const values = rootRow?.split(/\s+/) ?? [];
  const percent = Number(values[4]?.replace('%', ''));
  if (!Number.isFinite(percent)) throw new Error('磁盘指标格式不正确');
  return clampPercent(percent);
}

function parseLoad(line: string) {
  const load = Number(line.trim().split(/\s+/)[0]);
  if (!Number.isFinite(load)) throw new Error('负载指标格式不正确');
  return load;
}

function parseUptimeDays(line: string) {
  const uptimeSeconds = Number(line.trim().split(/\s+/)[0]);
  if (!Number.isFinite(uptimeSeconds)) throw new Error('运行时长指标格式不正确');
  return Math.max(0, uptimeSeconds / 86400);
}

function parseSystemInfo(osRaw: string, unameLine: string, cpuRaw: string): ServerSystemInfo {
  const osValues = new Map<string, string>();
  for (const line of osRaw.split(/\r?\n/)) {
    const match = line.match(/^([A-Z_]+)=(.*)$/);
    if (match) osValues.set(match[1], match[2].replace(/^"|"$/g, ''));
  }

  const unameParts = unameLine.trim().split(/\s+/).filter(Boolean);
  const cpuLines = cpuRaw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const modelLine = cpuLines.find((line) => line.startsWith('model name'));
  const coreLine = cpuLines.find((line) => /^\d+$/.test(line));

  return {
    os: osValues.get('PRETTY_NAME') || osValues.get('NAME') || '--',
    kernel: unameParts.length >= 2 ? `${unameParts[0]} ${unameParts[1]}` : unameLine || '--',
    arch: unameParts[unameParts.length - 1] || '--',
    cpuModel: modelLine?.split(':').slice(1).join(':').trim() || '--',
    cpuCores: coreLine ? Number(coreLine) : null,
    collector: 'Nocterm SSH Collector',
  };
}

function parseProcessInfo(raw: string): ServerProcessInfo {
  let processes: number | null = null;
  let threads: number | null = null;

  for (const line of raw.split(/\r?\n/)) {
    const [key, value] = line.trim().split(/\s+/);
    const count = Number(value);
    if (!Number.isFinite(count)) continue;
    if (key === 'processes') processes = count;
    if (key === 'threads') threads = count;
  }

  return { processes, threads };
}

function parseDiskDetails(raw: string, inodeRaw: string): ServerDiskInfo[] {
  const inodeByMount = new Map<string, number>();
  for (const row of parseDfRows(inodeRaw)) {
    inodeByMount.set(row.mount, row.usage);
  }

  return parseDfRows(raw).map((row) => ({
    ...row,
    inodeUsage: inodeByMount.get(row.mount) ?? null,
  }));
}

function parseDfRows(raw: string) {
  const pseudoFileSystems = new Set([
    'tmpfs',
    'devtmpfs',
    'overlay',
    'squashfs',
    'proc',
    'sysfs',
    'cgroup',
    'cgroup2',
    'debugfs',
    'tracefs',
    'securityfs',
    'devpts',
    'fusectl',
    'mqueue',
    'pstore',
    'autofs',
    'binfmt_misc',
    'rpc_pipefs',
    'nsfs',
  ]);
  const rows = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(1);

  return rows
    .map((line) => {
      const values = line.split(/\s+/);
      const filesystem = values[0] ?? '';
      const hasType = values.length >= 7;
      const fsType = hasType ? values[1] : '--';
      const sizeIndex = hasType ? 2 : 1;
      const mountIndex = hasType ? 6 : 5;
      const mount = values[mountIndex] ?? '';
      const sizeKb = Number(values[sizeIndex]);
      const usedKb = Number(values[sizeIndex + 1]);
      const usage = Number(values[sizeIndex + 3]?.replace('%', ''));
      if (
        !filesystem ||
        !mount ||
        pseudoFileSystems.has(fsType) ||
        !Number.isFinite(sizeKb) ||
        !Number.isFinite(usedKb) ||
        !Number.isFinite(usage)
      ) {
        return null;
      }
      return { filesystem, fsType, mount, sizeKb, usedKb, usage: clampPercent(usage) };
    })
    .filter(
      (
        row
      ): row is {
        filesystem: string;
        fsType: string;
        mount: string;
        sizeKb: number;
        usedKb: number;
        usage: number;
      } => Boolean(row)
    );
}

function parseNetworkInterfaces(
  currentRaw: string,
  previousRaw: string,
  sampleWindowSeconds: number
): ServerNetworkInfo[] {
  const previous = parseNetworkSnapshot(previousRaw);
  const current = parseNetworkSnapshot(currentRaw);

  return Array.from(current.values()).map((item) => {
    const previousItem = previous.get(item.name);
    const rxDelta =
      previousItem && item.rxBytes >= previousItem.rxBytes
        ? item.rxBytes - previousItem.rxBytes
        : null;
    const txDelta =
      previousItem && item.txBytes >= previousItem.txBytes
        ? item.txBytes - previousItem.txBytes
        : null;

    return {
      name: item.name,
      rxBytesPerSecond:
        rxDelta === null ? null : Math.max(0, Math.round(rxDelta / sampleWindowSeconds)),
      txBytesPerSecond:
        txDelta === null ? null : Math.max(0, Math.round(txDelta / sampleWindowSeconds)),
      rxErrors: item.rxErrors,
      rxDropped: item.rxDropped,
      txErrors: item.txErrors,
      txDropped: item.txDropped,
    };
  });
}

function parseNetworkSnapshot(raw: string) {
  const interfaces = new Map<
    string,
    {
      name: string;
      rxBytes: number;
      txBytes: number;
      rxErrors: number;
      txErrors: number;
      rxDropped: number;
      txDropped: number;
    }
  >();

  for (const line of raw.split(/\r?\n/)) {
    const [name, rest] = line.split(':');
    if (!rest || name.trim() === 'lo') continue;
    const values = rest.trim().split(/\s+/).map(Number);
    if (values.length >= 16 && values.every((value) => Number.isFinite(value))) {
      interfaces.set(name.trim(), {
        name: name.trim(),
        rxBytes: values[0],
        rxErrors: values[2],
        rxDropped: values[3],
        txBytes: values[8],
        txErrors: values[10],
        txDropped: values[11],
      });
    }
  }

  return interfaces;
}

function summarizeNetworkRate(networks: ServerNetworkInfo[]): ServerNetworkRate | null {
  let rxBytesPerSecond = 0;
  let txBytesPerSecond = 0;
  let hasRate = false;

  for (const item of networks) {
    if (item.rxBytesPerSecond !== null) {
      rxBytesPerSecond += item.rxBytesPerSecond;
      hasRate = true;
    }
    if (item.txBytesPerSecond !== null) {
      txBytesPerSecond += item.txBytesPerSecond;
      hasRate = true;
    }
  }

  return hasRate ? { rxBytesPerSecond, txBytesPerSecond } : null;
}

function clampPercent(value: number) {
  return Math.min(100, Math.max(0, round(value, 1)));
}

function round(value: number, precision: number) {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
}
