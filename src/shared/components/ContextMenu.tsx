import * as ContextMenuPrimitive from '@radix-ui/react-context-menu';
import type { ReactNode } from 'react';
import styles from './ContextMenu.module.css';

/** 右键菜单条目配置。 */
export interface ContextMenuItem {
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

interface ContextMenuProps {
  items: (ContextMenuItem | 'separator')[];
  children: ReactNode;
}

function ContextMenu({ items, children }: ContextMenuProps) {
  return (
    <ContextMenuPrimitive.Root>
      <ContextMenuPrimitive.Trigger asChild>{children}</ContextMenuPrimitive.Trigger>
      <ContextMenuPrimitive.Portal>
        <ContextMenuPrimitive.Content className={styles.menu}>
          {items.map((item, i) =>
            item === 'separator' ? (
              <ContextMenuPrimitive.Separator key={`sep-${i}`} className={styles.separator} />
            ) : (
              <ContextMenuPrimitive.Item
                key={item.label}
                className={`${styles.item} ${item.danger ? styles.danger : ''}`}
                disabled={item.disabled}
                onSelect={() => window.setTimeout(item.onClick, 0)}
              >
                {item.icon && <span className={styles.itemIcon}>{item.icon}</span>}
                {item.label}
              </ContextMenuPrimitive.Item>
            )
          )}
        </ContextMenuPrimitive.Content>
      </ContextMenuPrimitive.Portal>
    </ContextMenuPrimitive.Root>
  );
}

export default ContextMenu;
