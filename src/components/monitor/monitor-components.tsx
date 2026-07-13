import { memo, useEffect, useMemo, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { getConnectionIconOption } from '../connection/connection-icons';
import {
  formatCount,
  formatStorage,
  formatSwapSummary,
  getDiskMountLabel,
  getVisibleDisks,
} from './monitor-view-model';
import { getNextRefreshSecondsLeft } from './useMonitorCollection';
import type {
  Metric,
  MonitorIconType,
  MonitorServer,
  ScopeGroup,
  ServerStatus,
} from './monitor-types';
import styles from './Monitor.module.css';

const statusMeta: Record<ServerStatus, { label: string; className: string; dotClassName: string }> =
  {
    online: { label: '在线', className: styles.statusOnline, dotClassName: styles.dotGreen },
    warning: { label: '警告', className: styles.statusWarning, dotClassName: styles.dotOrange },
    risk: { label: '高风险', className: styles.statusRisk, dotClassName: styles.dotRed },
    checking: { label: '检测中', className: styles.statusChecking, dotClassName: styles.dotBlue },
    offline: { label: '离线', className: styles.statusOffline, dotClassName: styles.dotNeutral },
  };

export function Icon({ type }: { type: MonitorIconType }) {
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

export function StatusDot({ className }: { className: string }) {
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

interface ServerCardProps {
  server: MonitorServer;
  selected: boolean;
  onSelect: () => void;
  onDetails: () => void;
}

function isSameMetric(left: Metric, right: Metric) {
  return (
    left.label === right.label &&
    left.value === right.value &&
    left.suffix === right.suffix &&
    left.tone === right.tone
  );
}

function isSameMetrics(left: Metric[], right: Metric[]) {
  return (
    left.length === right.length &&
    left.every((metric, index) => isSameMetric(metric, right[index]))
  );
}

function isSameServerCardProps(prev: ServerCardProps, next: ServerCardProps) {
  return (
    prev.selected === next.selected &&
    prev.server.id === next.server.id &&
    prev.server.name === next.server.name &&
    prev.server.host === next.server.host &&
    prev.server.icon === next.server.icon &&
    prev.server.status === next.server.status &&
    prev.server.alert === next.server.alert &&
    prev.server.lastSeen === next.server.lastSeen &&
    prev.server.uptime === next.server.uptime &&
    prev.server.metricsReady === next.server.metricsReady &&
    isSameMetrics(prev.server.metrics, next.server.metrics)
  );
}

function ServerCardComponent({ server, selected, onSelect, onDetails }: ServerCardProps) {
  const meta = statusMeta[server.status];
  const iconOption = getConnectionIconOption(server.icon);
  const isOffline = server.status === 'offline';
  const metricsUnavailable = !server.metricsReady;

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
          <MetricBar key={metric.label} metric={metric} offline={metricsUnavailable} />
        ))}
      </div>

      {server.alert && <p className={styles.alertBox}>{server.alert}</p>}

      <footer className={styles.serverFooter}>
        <span>
          {server.metricsReady ? `运行 ${server.uptime} · ${server.lastSeen}` : server.lastSeen}
        </span>
      </footer>
    </article>
  );
}

export const ServerCard = memo(ServerCardComponent, isSameServerCardProps);

function DetailRow({ label, value }: { label: string; value?: string }) {
  return (
    <div className={styles.detailRow}>
      <span>{label}</span>
      <b>{value || '--'}</b>
    </div>
  );
}

export function FilterMenu<T extends string>({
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

export function RefreshCountdown({
  lastCollectedAt,
  lastFailedAt,
  refreshing,
  autoRefreshEnabled = true,
  onDue,
}: {
  lastCollectedAt: number;
  lastFailedAt: number;
  refreshing: boolean;
  autoRefreshEnabled?: boolean;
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

      if (autoRefreshEnabled && !refreshing && nextSecondsLeft <= 0) {
        void onDueRef.current();
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [autoRefreshEnabled, lastCollectedAt, lastFailedAt, refreshing]);

  if (refreshing) return <b>刷新中</b>;
  if (lastCollectedAt <= 0 && lastFailedAt <= 0) return <b>未刷新</b>;
  if (!autoRefreshEnabled && secondsLeft <= 0) return <b>可刷新</b>;

  return (
    <>
      <b>{secondsLeft}s</b>
      <span>{autoRefreshEnabled ? '后刷新' : '后可刷新'}</span>
    </>
  );
}

export function ServerDetailView({
  server,
  onBack,
}: {
  server: MonitorServer;
  onBack: () => void;
}) {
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

export function MonitorScopeModal({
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

  const selectedSet = useMemo(() => new Set(draftIds), [draftIds]);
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

  const handleSave = () => {
    const selectedIds = [...draftIds];
    onClose();
    window.setTimeout(() => {
      void Promise.resolve(onSave(selectedIds)).catch(() => undefined);
    }, 0);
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
              <button className={styles.scopePrimary} type="button" onClick={handleSave}>
                保存
              </button>
            </div>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
