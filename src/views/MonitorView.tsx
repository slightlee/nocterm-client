import { useEffect, useMemo, useState } from 'react';
import { useConnectionStore } from '../components/connection/connection-store';
import { useMonitorScope } from '../components/monitor/useMonitorScope';
import {
  buildSummaryItems,
  compareServers,
  matchesStatusFilter,
  sortOptions,
  statusFilterOptions,
  toMonitorServer,
  toScopeGroups,
} from '../components/monitor/monitor-view-model';
import { useMonitorCollection } from '../components/monitor/useMonitorCollection';
import type { SortKey, StatusFilter } from '../components/monitor/monitor-types';
import {
  FilterMenu,
  Icon,
  MonitorScopeModal,
  RefreshCountdown,
  ServerCard,
  ServerDetailView,
  StatusDot,
} from '../components/monitor/monitor-components';
import styles from '../components/monitor/Monitor.module.css';

function buildHeaderStats(servers: ReturnType<typeof toMonitorServer>[]) {
  return {
    onlineCount: servers.filter(
      (server) =>
        server.status === 'online' || server.status === 'warning' || server.status === 'risk'
    ).length,
    warningCount: servers.filter(
      (server) => server.status === 'warning' || server.status === 'risk'
    ).length,
    offlineCount: servers.filter((server) => server.status === 'offline').length,
  };
}

function MonitorView() {
  const { connections, groups, loading, loadError, loadConnections } = useConnectionStore();
  const [scopeModalOpen, setScopeModalOpen] = useState(false);
  const [selectedServerId, setSelectedServerId] = useState<string | null>(null);
  const [detailServerId, setDetailServerId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [groupFilter, setGroupFilter] = useState('all');
  const [sortKey, setSortKey] = useState<SortKey>('default');
  const { scopeSelection, scopeInitialized, saveScopeSelection } = useMonitorScope({
    connections,
    loading,
  });

  useEffect(() => {
    void loadConnections();
  }, [loadConnections]);

  const scopeGroups = useMemo(
    () => toScopeGroups(connections, groups, scopeSelection),
    [connections, groups, scopeSelection]
  );
  const collectableConnections = useMemo(
    () => connections.filter((connection) => scopeSelection.includes(connection.connectionId)),
    [connections, scopeSelection]
  );

  const { metricCollections, lastCollectedAt, lastFailedAt, refreshing, runCollection } =
    useMonitorCollection({
      collectableConnections,
      scopeInitialized,
    });

  const servers = useMemo(
    () =>
      connections
        .filter((connection) => scopeSelection.includes(connection.connectionId))
        .map((connection) =>
          toMonitorServer(connection, metricCollections[connection.connectionId])
        ),
    [connections, metricCollections, scopeSelection]
  );
  const liveSummaryItems = useMemo(() => buildSummaryItems(servers), [servers]);
  const liveHeaderStats = useMemo(() => buildHeaderStats(servers), [servers]);
  const [summaryItems, setSummaryItems] = useState(liveSummaryItems);
  const [headerStats, setHeaderStats] = useState(liveHeaderStats);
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

  useEffect(() => {
    if (refreshing) return;
    setSummaryItems(liveSummaryItems);
    setHeaderStats(liveHeaderStats);
  }, [liveHeaderStats, liveSummaryItems, refreshing]);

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
              <b>{headerStats.onlineCount}</b> 在线
            </span>
            <span className={styles.headerMeta}>
              <StatusDot className={styles.dotOrange} />
              <b>{headerStats.warningCount}</b> 告警
            </span>
            <span className={styles.headerMeta}>
              <StatusDot className={styles.dotNeutral} />
              <b>{headerStats.offlineCount}</b> 离线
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
        onSave={saveScopeSelection}
      />
    </main>
  );
}

export default MonitorView;
