import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../../shared/utils/tauri-runtime';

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

export function collectServerMetrics(connectionId: string): Promise<ServerMetrics> {
  return invoke<ServerMetrics>('collect_server_metrics', { connectionId });
}
