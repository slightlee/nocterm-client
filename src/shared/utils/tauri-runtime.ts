import type { UnlistenFn } from '@tauri-apps/api/event';

/** 统一判断当前是否运行在 Tauri 宿主内，避免浏览器预览误调用原生能力。 */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function noopUnlisten(): UnlistenFn {
  return () => {};
}
