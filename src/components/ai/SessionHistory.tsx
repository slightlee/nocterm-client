import { useEffect, useState } from 'react';
import { useAiStore } from './ai-store';
import { getSessions, deleteSession } from './ai-api';
import type { AiSession } from './ai-types';
import styles from './SessionHistory.module.css';

interface SessionHistoryProps {
  /** 关闭面板 */
  onClose: () => void;
}

function parseSessionTime(value?: string): Date | null {
  if (!value) return null;
  const normalized = value.includes('T') ? value : value.replace(' ', 'T');
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isSameDay(left: Date, right: Date): boolean {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

function formatTimeParts(date: Date): string {
  return date.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatSessionTime(session: AiSession): string {
  const date = parseSessionTime(session.updatedAt) ?? parseSessionTime(session.createdAt);
  if (!date) return '';

  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  if (isSameDay(date, now)) {
    return formatTimeParts(date);
  }
  if (isSameDay(date, yesterday)) {
    return `昨天 ${formatTimeParts(date)}`;
  }
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
    });
  }
  return date.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

function SessionHistory({ onClose }: SessionHistoryProps) {
  const sessions = useAiStore((s) => s.sessions);
  const activeSessionId = useAiStore((s) => s.activeSessionId);
  const setSessions = useAiStore((s) => s.setSessions);
  const loadSessionDetail = useAiStore((s) => s.loadSessionDetail);
  const removeSession = useAiStore((s) => s.removeSession);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    getSessions()
      .then((items) => {
        setSessions(items);
        setError('');
      })
      .catch((err: Error) => {
        setError(`加载会话列表失败：${err.message}`);
      });
  }, [setSessions]);

  const filtered = sessions.filter(
    (s) => !search || s.title.toLowerCase().includes(search.toLowerCase())
  );

  const handleSelect = (session: AiSession) => {
    loadSessionDetail(session.sessionId);
    onClose();
  };

  const handleDelete = (e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation();
    deleteSession(sessionId)
      .then(() => {
        removeSession(sessionId);
        setError('');
      })
      .catch((err: Error) => {
        setError(`删除会话失败：${err.message}`);
      });
  };

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <span className={styles.title}>历史会话</span>
        <button className={styles.closeBtn} onClick={onClose} title="关闭">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            width="14"
            height="14"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      <div className={styles.searchBox}>
        <input
          className={styles.searchInput}
          type="text"
          placeholder="搜索会话..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {error && <div className={styles.error}>{error}</div>}

      <div className={styles.list}>
        {filtered.length === 0 && <div className={styles.empty}>暂无会话</div>}
        {filtered.map((s) => (
          <div
            key={s.sessionId}
            className={`${styles.item} ${s.sessionId === activeSessionId ? styles.active : ''}`}
            onClick={() => handleSelect(s)}
          >
            <div className={styles.itemTitle}>{s.title || '未命名会话'}</div>
            <div className={styles.itemMeta}>
              <span>{formatSessionTime(s)}</span>
            </div>
            <button
              className={styles.deleteBtn}
              onClick={(e) => handleDelete(e, s.sessionId)}
              title="删除"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                width="12"
                height="12"
              >
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export default SessionHistory;
