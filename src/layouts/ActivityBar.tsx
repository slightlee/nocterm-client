import { useLocation, useNavigate } from 'react-router-dom';
import styles from './ActivityBar.module.css';

interface NavItem {
  id: string;
  title: string;
  path: string;
  label: string;
  icon: React.ReactNode;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'connections',
    title: 'Connections',
    path: '/connections',
    label: '连接',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
        <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
      </svg>
    ),
  },
  {
    id: 'sftp',
    title: 'SFTP File Manager',
    path: '/sftp',
    label: '文件',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z" />
      </svg>
    ),
  },
  {
    id: 'monitor',
    title: 'Server Monitor',
    path: '/monitor',
    label: '监控',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M4 19V5" />
        <path d="M4 14h4l2-6 4 11 2-5h4" />
      </svg>
    ),
  },
  {
    id: 'snippets',
    title: 'Command Snippets',
    path: '/snippets',
    label: '片段',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M8 9l-4 3 4 3" />
        <path d="M16 9l4 3-4 3" />
        <path d="M13 5l-2 14" />
      </svg>
    ),
  },
];

function ActivityBar() {
  const location = useLocation();
  const navigate = useNavigate();

  const isActive = (path: string) => location.pathname.startsWith(path);

  return (
    <nav className={styles.activityBar}>
      {/* macOS 红绿灯 */}
      <div className={styles.traffic}>
        <span className={`${styles.tdot} ${styles.close}`} />
        <span className={`${styles.tdot} ${styles.min}`} />
        <span className={`${styles.tdot} ${styles.max}`} />
      </div>

      <div className={styles.navItems}>
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            className={`${styles.navItem} ${isActive(item.path) ? styles.active : ''}`}
            title={item.title}
            onClick={() => navigate(item.path)}
          >
            {item.icon}
            <span className={styles.navLabel}>{item.label}</span>
          </button>
        ))}
      </div>

      <div className={styles.spacer} />

      <div className={styles.bottomSection}>
        <button
          className={styles.navItem}
          title="Settings"
          onClick={() => {
            /* Settings modal — 后续实现 */
          }}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .34 2l.06.06a2.1 2.1 0 1 1-3 3l-.06-.06a1.7 1.7 0 0 0-2-.36 1.7 1.7 0 0 0-1 1.64V21a2.1 2.1 0 1 1-4.2 0v-.1a1.7 1.7 0 0 0-1-1.64 1.7 1.7 0 0 0-2 .36l-.06.06a2.1 2.1 0 1 1-3-3l.06-.06a1.7 1.7 0 0 0 .36-2 1.7 1.7 0 0 0-1.64-1H3a2.1 2.1 0 1 1 0-4.2h.1a1.7 1.7 0 0 0 1.64-1 1.7 1.7 0 0 0-.36-2l-.06-.06a2.1 2.1 0 1 1 3-3l.06.06a1.7 1.7 0 0 0 2 .36H9.5A1.7 1.7 0 0 0 10.5 3V3a2.1 2.1 0 1 1 4.2 0v.1a1.7 1.7 0 0 0 1 1.64 1.7 1.7 0 0 0 2-.36l.06-.06a2.1 2.1 0 1 1 3 3l-.06.06a1.7 1.7 0 0 0-.36 2v.12A1.7 1.7 0 0 0 21 10.5h.1a2.1 2.1 0 1 1 0 4.2h-.1a1.7 1.7 0 0 0-1.6.3Z" />
          </svg>
          <span className={styles.navLabel}>设置</span>
        </button>

        <div className={styles.avatar} title="Account">
          D
        </div>
      </div>
    </nav>
  );
}

export default ActivityBar;
