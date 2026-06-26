import styles from './ResizeHandle.module.css';

interface ResizeHandleProps {
  onMouseDown: (e: React.MouseEvent) => void;
  onDoubleClick?: () => void;
}

function ResizeHandle({ onMouseDown, onDoubleClick }: ResizeHandleProps) {
  return (
    <div
      className={styles.handle}
      data-no-window-drag="true"
      onMouseDown={onMouseDown}
      onDoubleClick={onDoubleClick}
    />
  );
}

export default ResizeHandle;
