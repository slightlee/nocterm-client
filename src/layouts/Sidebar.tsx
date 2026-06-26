import styles from './Sidebar.module.css';

interface SidebarProps {
  children: React.ReactNode;
}

function Sidebar({ children }: SidebarProps) {
  return (
    <aside className={styles.sidebar}>
      <div className={styles.content}>{children}</div>
    </aside>
  );
}

export default Sidebar;
