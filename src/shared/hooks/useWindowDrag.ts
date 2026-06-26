import { useCallback, type MouseEvent } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';

const TOP_DRAG_HEIGHT = 52;
const TRAFFIC_LIGHT_SAFE_WIDTH = 92;

const NO_DRAG_SELECTOR = [
  'a',
  'button',
  'input',
  'textarea',
  'select',
  '[contenteditable="true"]',
  '[data-no-window-drag="true"]',
  '[role="button"]',
].join(',');

function isNoDragTarget(target: EventTarget | null) {
  return target instanceof HTMLElement && target.closest(NO_DRAG_SELECTOR);
}

function startWindowDrag(event: MouseEvent<HTMLElement>) {
  event.preventDefault();
  document.documentElement.style.cursor = 'default';
  document.body.style.cursor = 'default';

  const resetCursor = () => {
    document.documentElement.style.cursor = '';
    document.body.style.cursor = '';
    window.removeEventListener('mouseup', resetCursor);
    window.removeEventListener('blur', resetCursor);
  };

  window.addEventListener('mouseup', resetCursor, { once: true });
  window.addEventListener('blur', resetCursor, { once: true });

  void getCurrentWindow().startDragging().catch(resetCursor);
}

/** 自定义标题栏区域拖拽窗口，交互控件会自动跳过。 */
export function useWindowDrag() {
  return useCallback((event: MouseEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    if (isNoDragTarget(event.target)) return;

    startWindowDrag(event);
  }, []);
}

/** 顶部透明标题栏拖拽带，避开 macOS 红黄绿按钮和交互控件。 */
export function useTopWindowDrag() {
  return useCallback((event: MouseEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    if (event.clientY > TOP_DRAG_HEIGHT) return;
    if (event.clientX < TRAFFIC_LIGHT_SAFE_WIDTH && event.clientY < TOP_DRAG_HEIGHT) return;
    if (isNoDragTarget(event.target)) return;

    startWindowDrag(event);
  }, []);
}
