import type { ConnectionIcon } from '../connection/connection-types';
import type {
  ServerDiskInfo,
  ServerProcessInfo,
  ServerSwapInfo,
  ServerSystemInfo,
} from './monitor-api';

export type ServerStatus = 'online' | 'warning' | 'offline' | 'risk' | 'checking';
export type StatusFilter = 'all' | 'online' | 'warning' | 'offline';
export type SortKey = 'default' | 'name' | 'cpu' | 'memory' | 'disk';

export interface Metric {
  label: string;
  value: number | null;
  suffix?: string;
  tone?: 'blue' | 'green' | 'orange' | 'red';
}

export interface MonitorServer {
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

export interface FilterItem {
  id: string;
  label: string;
  description: string;
  count?: number;
  tone: 'blue' | 'green' | 'orange' | 'red' | 'neutral';
}

export interface ScopeServer {
  id: string;
  name: string;
  description: string;
  host: string;
  monitored: boolean;
}

export interface ScopeGroup {
  id: string;
  name: string;
  description: string;
  tag: string;
  tone: FilterItem['tone'];
  servers: ScopeServer[];
}

export interface SummaryItem {
  label: string;
  value: string;
  detail: string;
  tone: 'default' | 'warning' | 'danger';
}

export type MonitorIconType =
  | FilterItem['tone']
  | 'search'
  | 'scope'
  | 'refresh'
  | 'database'
  | 'web'
  | 'test'
  | 'local';
