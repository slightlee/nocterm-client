import styles from './AppLoadingFallback.module.css';

function AppLoadingFallback() {
  return (
    <div className={styles.fallback} role="status" aria-label="正在加载 Nocterm">
      <div className={styles.mark}>N</div>
      <div className={styles.content}>
        <strong>Nocterm</strong>
        <span>正在加载工作区...</span>
      </div>
    </div>
  );
}

export default AppLoadingFallback;
