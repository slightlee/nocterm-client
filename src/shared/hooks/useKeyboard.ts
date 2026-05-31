import { useEffect } from 'react';

interface KeyboardShortcut {
  key: string;
  meta?: boolean;
  shift?: boolean;
  handler: (e: KeyboardEvent) => void;
}

/**
 * 注册全局键盘快捷键
 * macOS 用 metaKey (⌘)，Windows/Linux 用 ctrlKey
 */
export function useKeyboard(shortcuts: KeyboardShortcut[]) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      for (const shortcut of shortcuts) {
        const modKey = e.metaKey || e.ctrlKey;
        const matchMod = shortcut.meta ? modKey : !modKey;
        const matchShift = shortcut.shift ? e.shiftKey : !e.shiftKey;

        if (matchMod && matchShift && e.key === shortcut.key) {
          e.preventDefault();
          shortcut.handler(e);
          return;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [shortcuts]);
}
