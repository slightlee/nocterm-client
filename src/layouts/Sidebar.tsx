import { useResize } from '../shared/hooks/useResize';
import ResizeHandle from '../shared/components/ResizeHandle';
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
  const { width, handleMouseDown, resetWidth } = useResize({
    defaultWidth,
    minWidth,
    maxWidth,
    direction: 'right',
    onWidthChange,
  });

  return (
    <aside className={styles.sidebar} style={{ width }}>
      <div className={styles.content}>{children}</div>
      <ResizeHandle onMouseDown={handleMouseDown} onDoubleClick={resetWidth} />
    </aside>
  );
}

export default Sidebar;
