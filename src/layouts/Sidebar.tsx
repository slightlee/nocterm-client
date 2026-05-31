import { useState, useCallback, useRef } from 'react';
import styles from './Sidebar.module.css';

interface SidebarProps {
  children: React.ReactNode;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  onWidthChange?: (width: number) => void;
}

function Sidebar({
  children,
  defaultWidth = 240,
  minWidth = 180,
  maxWidth = 400,
  onWidthChange,
}: SidebarProps) {
  const [width, setWidth] = useState(defaultWidth);
  const isDragging = useRef(false);
  const sidebarRef = useRef<HTMLElement>(null);

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      isDragging.current = true;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const startX = e.clientX;
      const startWidth = width;

      const handleMouseMove = (e: MouseEvent) => {
        if (!isDragging.current) return;
        const delta = e.clientX - startX;
        const newWidth = Math.min(maxWidth, Math.max(minWidth, startWidth + delta));
        setWidth(newWidth);
        onWidthChange?.(newWidth);
      };

      const handleMouseUp = () => {
        isDragging.current = false;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
      };

      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    },
    [width, minWidth, maxWidth, onWidthChange]
  );

  // 双击重置宽度
  const handleDoubleClick = useCallback(() => {
    setWidth(defaultWidth);
    onWidthChange?.(defaultWidth);
  }, [defaultWidth, onWidthChange]);

  return (
    <aside ref={sidebarRef} className={styles.sidebar} style={{ width }}>
      <div className={styles.content}>{children}</div>
      <div
        className={styles.resizeHandle}
        onMouseDown={handleMouseDown}
        onDoubleClick={handleDoubleClick}
      />
    </aside>
  );
}

export default Sidebar;
