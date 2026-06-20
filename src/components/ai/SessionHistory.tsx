import { useEffect, useState } from 'react';
import { useAiStore } from './ai-store';
import { getSessions, deleteSession } from './ai-api';
import { showToast } from '../../shared/components/Toast';
import type { AiSession } from './ai-types';
import styles from './SessionHistory.module.css';

interface SessionHistoryProps {
  /** 关闭面板 */
  onClose: () => void;
}

function SessionHistory({ onClose }: SessionHistoryProps) {
  const sessions = useAiStore((s) => s.sessions);
  const activeSessionId = useAiStore((s) => s.activeSessionId);
  const setSessions = useAiStore((s) => s.setSessions);
  const loadSessionDetail = useAiStore((s) => s.loadSessionDetail);
  const removeSession = useAiStore((s) => s.removeSession);
  const [search, setSearch] = useState('');

  useEffect(() => {
    getSessions()
      .then(setSessions)
      .catch((err: Error) => {
        showToast('error', `加载会话列表失败: ${err.message}`);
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
      .then(() => removeSession(sessionId))
      .catch((err: Error) => {
        showToast('error', `删除会话失败: ${err.message}`);
      });
  };

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <span className={styles.title}>History</span>
        <button className={styles.closeBtn} onClick={onClose} title="Close">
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
          placeholder="Search sessions..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className={styles.list}>
        {filtered.length === 0 && <div className={styles.empty}>No sessions</div>}
        {filtered.map((s) => (
          <div
            key={s.sessionId}
            className={`${styles.item} ${s.sessionId === activeSessionId ? styles.active : ''}`}
            onClick={() => handleSelect(s)}
          >
            <div className={styles.itemTitle}>{s.title || 'Untitled'}</div>
            <div className={styles.itemMeta}>
              <span>{s.model}</span>
            </div>
            <button
              className={styles.deleteBtn}
              onClick={(e) => handleDelete(e, s.sessionId)}
              title="Delete"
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
