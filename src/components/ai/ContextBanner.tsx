import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import styles from './ContextBanner.module.css';

interface ContextBannerProps {
  /** 当前连接信息，null 表示无终端连接 */
  connection: {
    name: string;
    host: string;
  } | null;
}

function ContextBanner({ connection }: ContextBannerProps) {
  const [visible, setVisible] = useState(false);
  const [highlight, setHighlight] = useState(false);
  const prevConnRef = useRef(connection);

  useEffect(() => {
    const changed = prevConnRef.current !== connection;
    prevConnRef.current = connection;

    if (connection) {
      setVisible(true);
      // 连接切换时高亮闪烁
      if (changed) {
        setHighlight(true);
        const timer = setTimeout(() => setHighlight(false), 1500);
        return () => clearTimeout(timer);
      }
    } else {
      setVisible(false);
    }
  }, [connection]);

  if (!visible || !connection) return null;

  return (
    <div className={clsx(styles.banner, highlight && styles.highlight)}>
      <span className={styles.dot} aria-hidden="true" />
      <span className={styles.label}>当前上下文</span>
      <span className={styles.host} title={`${connection.name} (${connection.host})`}>
        {connection.host}
      </span>
    </div>
  );
}

export default ContextBanner;
