import { useRef, useCallback } from 'react';

/** Tauri 环境检测 */
function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI__' in window;
}

interface UseFilePickerOptions {
  /** 文件过滤器（仅 Tauri 用） */
  filters?: { name: string; extensions: string[] }[];
}

interface PickFileResult {
  /** 文件内容 */
  content: string;
  /** 文件路径或文件名 */
  path: string;
}

interface UseFilePickerResult {
  /** 打开文件选择器，返回内容+路径（取消返回 null） */
  pickFile: () => Promise<PickFileResult | null>;
  /** 浏览器回退：<input> 元素的 ref，需要渲染到 DOM 中 */
  fileInputRef: React.RefObject<HTMLInputElement>;
}

/**
 * 统一文件选择 hook —— Tauri 用原生对话框，浏览器用 <input type="file">。
 * 调用者只关心 pickFile() → { content, path }。
 */
export function useFilePicker(options?: UseFilePickerOptions): UseFilePickerResult {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const pickFile = useCallback(async (): Promise<PickFileResult | null> => {
    if (isTauri()) {
      return pickFileTauri(options?.filters);
    }
    return pickFileBrowser(fileInputRef);
  }, [options?.filters]);

  return { pickFile, fileInputRef };
}

/** Tauri 原生文件对话框 */
async function pickFileTauri(
  filters?: { name: string; extensions: string[] }[]
): Promise<PickFileResult | null> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const { readTextFile } = await import('@tauri-apps/plugin-fs');

  const selected = await open({
    multiple: false,
    filters: filters ?? [{ name: 'Key files', extensions: ['pem', 'key', 'pub', 'txt'] }],
    title: 'Select SSH Private Key',
  });

  if (!selected || typeof selected !== 'string') return null;

  const content = await readTextFile(selected);
  // selected 是完整路径，取文件名展示
  const path = selected.split('/').pop() ?? selected;

  return { content, path };
}

/** 浏览器回退：<input type="file"> + FileReader */
function pickFileBrowser(ref: React.RefObject<HTMLInputElement>): Promise<PickFileResult | null> {
  return new Promise((resolve) => {
    const input = ref.current;
    if (!input) {
      resolve(null);
      return;
    }

    // 重置 value，允许重复选择同一文件
    input.value = '';
    input.click();

    const handleChange = () => {
      cleanup();
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }

      const reader = new FileReader();
      reader.onload = () => resolve({ content: reader.result as string, path: file.name });
      reader.onerror = () => resolve(null);
      reader.readAsText(file);
    };

    const handleCancel = () => {
      cleanup();
      resolve(null);
    };

    const cleanup = () => {
      input.removeEventListener('change', handleChange);
      input.removeEventListener('cancel', handleCancel);
    };

    input.addEventListener('change', handleChange, { once: true });
    input.addEventListener('cancel', handleCancel, { once: true });
  });
}
