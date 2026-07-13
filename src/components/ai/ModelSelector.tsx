import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  customProfileIdFromSelection,
  isCustomModelSelection,
  toCustomModelSelection,
  useAiStore,
} from './ai-store';
import styles from './ModelSelector.module.css';

/**
 * AI 面板模型选择器：平台 + 自定义。
 * 菜单 portal 到 body，避免被输入框 overflow 裁切。
 */
function ModelSelector() {
  const model = useAiStore((s) => s.model);
  const platformModels = useAiStore((s) => s.platformModels);
  const customModels = useAiStore((s) => s.customModels);
  const platformModelsLoaded = useAiStore((s) => s.platformModelsLoaded);
  const platformModelsError = useAiStore((s) => s.platformModelsError);
  const isStreaming = useAiStore((s) => s.isStreaming);
  const setModel = useAiStore((s) => s.setModel);
  const loadPlatformModels = useAiStore((s) => s.loadPlatformModels);
  const loadCustomModels = useAiStore((s) => s.loadCustomModels);

  const [open, setOpen] = useState(false);
  const [menuBox, setMenuBox] = useState<{
    left: number;
    bottom: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void loadPlatformModels();
    void loadCustomModels();
  }, [loadPlatformModels, loadCustomModels]);

  // 已选自定义模型若丢失 Key，回落到平台默认
  useEffect(() => {
    if (!isCustomModelSelection(model)) return;
    const profileId = customProfileIdFromSelection(model);
    const profile = customModels.find((item) => item.profileId === profileId);
    if (profile && !profile.hasApiKey) {
      const fallback =
        platformModels.find((item) => item.isDefault)?.modelKey ?? platformModels[0]?.modelKey;
      if (fallback) setModel(fallback);
    }
  }, [model, customModels, platformModels, setModel]);

  const updateMenuPosition = useCallback(() => {
    const trigger = rootRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const gap = 6;
    const edge = 8;
    const preferredMax = 320;
    // 输入框在底部：默认向上展开，高度吃满上方可用空间
    const spaceAbove = Math.max(120, rect.top - gap - edge);
    const maxHeight = Math.min(preferredMax, spaceAbove);
    const width = Math.max(220, Math.min(280, Math.max(rect.width, 220)));
    let left = rect.left;
    left = Math.min(Math.max(edge, left), window.innerWidth - width - edge);

    setMenuBox({
      left,
      bottom: window.innerHeight - rect.top + gap,
      width,
      maxHeight,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setMenuBox(null);
      return;
    }
    updateMenuPosition();
    const onReposition = () => updateMenuPosition();
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open, updateMenuPosition, platformModels.length, customModels.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const customId = customProfileIdFromSelection(model);
  const selectedCustom = customModels.find((item) => item.profileId === customId);
  const selectedPlatform = platformModels.find((item) => item.modelKey === model);

  const label =
    selectedCustom?.displayName ??
    selectedPlatform?.displayName ??
    (isCustomModelSelection(model) ? '自定义模型' : model) ??
    '选择模型';

  const menu =
    open && menuBox
      ? createPortal(
          <div
            ref={menuRef}
            className={styles.menu}
            role="listbox"
            aria-label="模型列表"
            style={{
              left: menuBox.left,
              bottom: menuBox.bottom,
              width: menuBox.width,
              maxHeight: menuBox.maxHeight,
            }}
          >
            <div className={styles.groupLabel}>平台</div>
            {!platformModelsLoaded && <div className={styles.empty}>加载中…</div>}
            {platformModelsLoaded && platformModels.length === 0 && (
              <div className={styles.empty}>
                {platformModelsError ? '无法加载平台模型' : '暂无平台模型'}
              </div>
            )}
            {platformModels.map((item) => {
              const active = item.modelKey === model;
              return (
                <button
                  key={item.modelKey}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`${styles.option} ${active ? styles.optionActive : ''}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    setModel(item.modelKey);
                    setOpen(false);
                  }}
                >
                  <span className={styles.optionName}>{item.displayName}</span>
                  {item.description ? (
                    <span className={styles.optionDesc}>{item.description}</span>
                  ) : null}
                </button>
              );
            })}

            <div className={styles.groupLabel}>自定义</div>
            {customModels.length === 0 && (
              <div className={styles.empty}>在设置 → AI 与模型 中添加</div>
            )}
            {customModels.map((item) => {
              const value = toCustomModelSelection(item.profileId);
              const active = value === model;
              const disabled = !item.hasApiKey;
              return (
                <button
                  key={item.profileId}
                  type="button"
                  role="option"
                  aria-selected={active}
                  aria-disabled={disabled || undefined}
                  disabled={disabled}
                  className={`${styles.option} ${active ? styles.optionActive : ''} ${
                    disabled ? styles.optionDisabled : ''
                  }`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    if (disabled) return;
                    setModel(value);
                    setOpen(false);
                  }}
                >
                  <span className={styles.optionName}>{item.displayName}</span>
                  <span className={styles.optionDesc}>
                    {item.modelId}
                    {disabled ? ' · 未配置 Key' : ''}
                  </span>
                </button>
              );
            })}
          </div>,
          document.body
        )
      : null;

  return (
    <div className={styles.root} ref={rootRef}>
      <button
        type="button"
        className={`${styles.trigger} ${open ? styles.triggerOpen : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="选择 AI 模型"
        disabled={isStreaming}
        title={platformModelsError ? `模型列表：${platformModelsError}` : '选择模型'}
        onClick={() => setOpen((value) => !value)}
      >
        <span className={styles.triggerLabel}>{label}</span>
        <svg className={styles.chevron} viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {menu}
    </div>
  );
}

export default ModelSelector;
