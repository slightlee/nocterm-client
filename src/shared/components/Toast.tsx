import { useState, useEffect, useCallback } from 'react';
import { on, off } from '../utils/event-bus';
import styles from './Toast.module.css';

interface ToastItem {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

let nextId = 0;

function Toast() {
  const [items, setItems] = useState<ToastItem[]>([]);

  const remove = useCallback((id: number) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    const handler = (payload: unknown) => {
      const { type, message } = payload as { type: ToastItem['type']; message: string };
      const id = nextId++;
      setItems((prev) => [...prev, { id, type, message }]);
      setTimeout(() => remove(id), 4000);
    };

    on('toast:show', handler);
    return () => off('toast:show', handler);
  }, [remove]);

  if (items.length === 0) return null;

  return (
    <div className={styles.container}>
      {items.map((t) => (
        <div key={t.id} className={`${styles.toast} ${styles[t.type]}`}>
          <span className={styles.message}>{t.message}</span>
          <button className={styles.close} onClick={() => remove(t.id)}>
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

/** 便捷方法 */
export function showToast(type: ToastItem['type'], message: string) {
  import('../utils/event-bus').then(({ emit }) => emit('toast:show', { type, message }));
}

export default Toast;
