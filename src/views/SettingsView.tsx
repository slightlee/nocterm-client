import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore, type Theme } from '../shared/store/useAppStore';
import {
  createEmptyAiModelProfile,
  deleteAiModelProfile,
  getAiModelApiKey,
  upsertAiModelProfile,
  type AiModelProfile,
  type AiModelProtocol,
} from '../components/ai/ai-model-profile-api';
import { discoverCustomModels, type DiscoveredUpstreamModel } from '../components/ai/ai-api';
import {
  applyProtocolChange,
  PROTOCOL_BASE_URL_PLACEHOLDER,
} from '../components/ai/ai-model-defaults';
import {
  customProfileIdFromSelection,
  isCustomModelSelection,
  useAiStore,
} from '../components/ai/ai-store';
import { formatApiError } from '../shared/api/http-client';
import { isTauriRuntime } from '../shared/utils/tauri-runtime';
import appIcon from '../../src-tauri/icons/icon.png';
import styles from './SettingsView.module.css';

type CategoryId = 'appearance' | 'ai' | 'about';

interface Category {
  id: CategoryId;
  name: string;
  desc: string;
}

const CATEGORIES: Category[] = [
  { id: 'appearance', name: '外观', desc: '主题、终端字体' },
  { id: 'ai', name: 'AI 与模型', desc: '平台模型与自定义端点' },
  { id: 'about', name: '关于', desc: '产品、版本' },
];

const CATEGORY_META: Record<CategoryId, { title: string; desc: string }> = {
  appearance: {
    title: '外观',
    desc: '调整 Nocterm 的基础显示偏好。',
  },
  ai: {
    title: 'AI 与模型',
    desc: '查看平台模型，管理自定义端点；选用在 AI 面板。',
  },
  about: {
    title: '关于',
    desc: '产品信息',
  },
};

const PROTOCOL_OPTIONS: { value: AiModelProtocol; label: string }[] = [
  { value: 'openai_compatible', label: 'OpenAI 兼容' },
  { value: 'anthropic', label: 'Anthropic 兼容' },
];

function protocolLabel(protocol: string): string {
  return PROTOCOL_OPTIONS.find((item) => item.value === protocol)?.label ?? protocol;
}

function SettingSection({ children }: { children: React.ReactNode }) {
  return <section className={styles.section}>{children}</section>;
}

function SettingRow({
  name,
  desc,
  children,
}: {
  name: string;
  desc: string;
  children: React.ReactNode;
}) {
  return (
    <div className={styles.row}>
      <div className={styles.rowCopy}>
        <div className={styles.rowName}>{name}</div>
        <div className={styles.rowDesc}>{desc}</div>
      </div>
      <div className={styles.rowControl}>{children}</div>
    </div>
  );
}

type SelectOption<T extends string> = {
  value: T;
  label: string;
  group?: string;
  description?: string;
  disabled?: boolean;
};

type SelectMenuPlacement = 'down' | 'up';

function SelectControl<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  wide,
  menuAlign = 'right',
  /** 覆盖触发器文案（只读浏览时用，避免误显示成「当前选用某模型」） */
  buttonLabel,
  /** 只读浏览：点选项只收起，不回调 onChange、不高亮选中 */
  browseOnly,
}: {
  value: T;
  onChange: (value: T) => void;
  options: SelectOption<T>[];
  ariaLabel: string;
  wide?: boolean;
  menuAlign?: 'left' | 'right';
  buttonLabel?: string;
  browseOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<SelectMenuPlacement>('down');
  const [menuBox, setMenuBox] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const selected = browseOnly ? undefined : options.find((option) => option.value === value);
  const triggerText = buttonLabel ?? selected?.label ?? value;

  const grouped = useMemo(() => {
    const groups: { name: string | null; items: SelectOption<T>[] }[] = [];
    for (const option of options) {
      const name = option.group ?? null;
      const last = groups[groups.length - 1];
      if (last && last.name === name) {
        last.items.push(option);
      } else {
        groups.push({ name, items: [option] });
      }
    }
    return groups;
  }, [options]);

  /**
   * 按触发器在视口中的位置决定向上/向下展开，并用 fixed + portal 跳出弹窗 overflow 裁切。
   */
  const updateMenuPosition = useCallback(() => {
    const trigger = wrapRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const gap = 6;
    const edge = 8;
    const preferredMax = 280;
    const minUseful = 140;
    const spaceBelow = window.innerHeight - rect.bottom - gap - edge;
    const spaceAbove = rect.top - gap - edge;
    // 下方不够用且上方更充裕时翻到上方（模型框靠近弹窗底部时尤其重要）
    const openUp = spaceBelow < minUseful && spaceAbove > spaceBelow;
    const available = openUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(120, Math.min(preferredMax, available));
    const width = Math.max(rect.width, wide ? 260 : 208);
    let left = menuAlign === 'left' ? rect.left : rect.right - width;
    left = Math.min(Math.max(edge, left), window.innerWidth - width - edge);

    setPlacement(openUp ? 'up' : 'down');
    setMenuBox(
      openUp
        ? {
            bottom: window.innerHeight - rect.top + gap,
            left,
            width,
            maxHeight,
          }
        : {
            top: rect.bottom + gap,
            left,
            width,
            maxHeight,
          }
    );
  }, [menuAlign, wide]);

  useLayoutEffect(() => {
    if (!open) {
      setMenuBox(null);
      return;
    }
    updateMenuPosition();
    const onReposition = () => updateMenuPosition();
    window.addEventListener('resize', onReposition);
    // 捕获滚动：弹窗内部滚动也会触发
    window.addEventListener('scroll', onReposition, true);
    return () => {
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open, updateMenuPosition, options.length]);

  // 菜单 portal 到 body 后，用外部点击关闭（blur 管不到 portal 节点）
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const menu =
    open && menuBox
      ? createPortal(
          <div
            ref={menuRef}
            className={`${styles.selectMenu} ${styles.selectMenuPortal} ${
              placement === 'up' ? styles.selectMenuUp : ''
            } ${wide ? styles.selectMenuWide : ''}`}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              top: menuBox.top,
              bottom: menuBox.bottom,
              left: menuBox.left,
              width: menuBox.width,
              maxHeight: menuBox.maxHeight,
            }}
          >
            {grouped.map((group, groupIndex) => (
              <div key={`${group.name ?? 'default'}-${groupIndex}`} className={styles.selectGroup}>
                {group.name ? <div className={styles.selectGroupLabel}>{group.name}</div> : null}
                {group.items.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={option.value === value}
                    aria-disabled={option.disabled || undefined}
                    disabled={option.disabled}
                    className={`${styles.selectOption} ${
                      !browseOnly && option.value === value ? styles.selectOptionActive : ''
                    } ${wide ? styles.selectOptionStacked : ''} ${
                      option.disabled ? styles.selectOptionDisabled : ''
                    }`}
                    onMouseDown={(event) => {
                      // 防止按钮失焦抢事件
                      event.preventDefault();
                    }}
                    onClick={() => {
                      if (option.disabled) return;
                      if (!browseOnly) onChange(option.value);
                      setOpen(false);
                    }}
                  >
                    <span className={styles.selectOptionLabel}>{option.label}</span>
                    {option.description ? (
                      <span className={styles.selectOptionDesc}>{option.description}</span>
                    ) : null}
                  </button>
                ))}
              </div>
            ))}
          </div>,
          document.body
        )
      : null;

  return (
    <div ref={wrapRef} className={`${styles.selectWrap} ${wide ? styles.selectWrapWide : ''}`}>
      <button
        type="button"
        className={`${styles.selectButton} ${open ? styles.selectButtonOpen : ''} ${
          wide || buttonLabel ? styles.selectButtonSans : ''
        }`}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span className={styles.selectButtonLabel}>{triggerText}</span>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {menu}
    </div>
  );
}

function AiModelsSettings() {
  const model = useAiStore((s) => s.model);
  const setModel = useAiStore((s) => s.setModel);
  const platformModels = useAiStore((s) => s.platformModels);
  const customModels = useAiStore((s) => s.customModels);
  const customModelsError = useAiStore((s) => s.customModelsError);
  const platformModelsLoaded = useAiStore((s) => s.platformModelsLoaded);
  const loadCustomModels = useAiStore((s) => s.loadCustomModels);
  const loadPlatformModels = useAiStore((s) => s.loadPlatformModels);

  const [editing, setEditing] = useState<AiModelProfile | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<DiscoveredUpstreamModel[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    void loadPlatformModels();
    void loadCustomModels();
  }, [loadCustomModels, loadPlatformModels]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 2400);
    return () => window.clearTimeout(timer);
  }, [message]);

  useEffect(() => {
    if (!editing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || busy || discovering) return;
      setEditing(null);
      setIsNew(false);
      setApiKeyDraft('');
      setError(null);
      setDiscoveredModels([]);
    };
    document.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [editing, busy, discovering]);

  // 选中的自定义模型若无 Key，回落到平台预制模型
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

  // 平台模型：一行下拉只读浏览（触发器不写具体模型名，避免被当成「正在使用」）
  const platformOptions = useMemo(() => {
    return platformModels.map((item) => ({
      value: item.modelKey,
      label: item.displayName,
      description: item.description,
    }));
  }, [platformModels]);

  const platformBrowseLabel = useMemo(() => {
    if (!platformModelsLoaded && platformModels.length === 0) return '加载中…';
    if (platformModels.length === 0) return '暂无模型';
    return '查看全部';
  }, [platformModels, platformModelsLoaded]);

  const flash = (text: string) => {
    setMessage(text);
    setError(null);
  };

  const startCreate = () => {
    setEditing(createEmptyAiModelProfile());
    setIsNew(true);
    setApiKeyDraft('');
    setShowApiKey(false);
    setDiscoveredModels([]);
    setMessage(null);
    setError(null);
  };

  const startEdit = (profile: AiModelProfile) => {
    setEditing({ ...profile });
    setIsNew(false);
    setApiKeyDraft('');
    setShowApiKey(false);
    setDiscoveredModels([]);
    setMessage(null);
    setError(null);
  };

  const closeEditor = (options?: { force?: boolean }) => {
    if (!options?.force && (busy || discovering)) return;
    setEditing(null);
    setIsNew(false);
    setApiKeyDraft('');
    setShowApiKey(false);
    setError(null);
    setDiscoveredModels([]);
  };

  const onProtocolChange = (protocol: AiModelProtocol) => {
    if (!editing) return;
    setEditing({
      ...editing,
      protocol,
      baseUrl: applyProtocolChange(editing.baseUrl, protocol),
      modelId: '',
    });
    setDiscoveredModels([]);
  };

  /** 从下拉点选模型：写入 modelId；显示名为空时自动带上 */
  const selectDiscoveredModel = (modelId: string) => {
    const item = discoveredModels.find((m) => m.id === modelId);
    const label = item?.name?.trim() || modelId;
    setEditing((prev) => {
      if (!prev) return prev;
      const displayName = prev.displayName.trim() ? prev.displayName : label;
      return { ...prev, modelId, displayName };
    });
    setError(null);
    setMessage(null);
  };

  /** 获取成功后：模型框变成可反复开关的下拉 */
  const discoveredModelOptions = useMemo(() => {
    const opts = discoveredModels.map((m) => ({
      value: m.id,
      label: m.id,
      description: m.name && m.name !== m.id ? m.name : undefined,
    }));
    // 当前值若不在列表里，也挂上以免下拉显示空白
    const current = editing?.modelId?.trim();
    if (current && !opts.some((o) => o.value === current)) {
      opts.unshift({ value: current, label: current, description: undefined });
    }
    return opts;
  }, [discoveredModels, editing?.modelId]);

  const resolveEditorApiKey = async (): Promise<string | null> => {
    if (!editing) return null;
    let key = apiKeyDraft.trim();
    if (!key && editing.hasApiKey) {
      try {
        key = await getAiModelApiKey(editing.profileId);
      } catch {
        setError('无法读取已保存的 API Key，请重新填写');
        return null;
      }
    }
    if (!key) {
      setError('请填写 API Key');
      return null;
    }
    return key;
  };

  const save = async () => {
    if (!editing) return;
    if (!editing.displayName.trim()) {
      setError('请填写显示名称');
      return;
    }
    if (!editing.baseUrl.trim() || !editing.modelId.trim()) {
      setError('请填写 Base URL 与模型');
      return;
    }
    if (isNew && !apiKeyDraft.trim()) {
      setError('请填写 API Key');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const wasNew = isNew;
      await upsertAiModelProfile(editing, apiKeyDraft || undefined);
      closeEditor({ force: true });
      await loadCustomModels();
      flash(wasNew ? '已添加模型' : '已保存');
    } catch (err) {
      setError(formatApiError(err, '保存失败'));
    } finally {
      setBusy(false);
    }
  };

  const runDiscover = async () => {
    if (!editing) return;
    if (!editing.baseUrl.trim()) {
      setError('请先填写 Base URL');
      return;
    }
    const key = await resolveEditorApiKey();
    if (!key) return;

    setDiscovering(true);
    setError(null);
    setMessage(null);
    try {
      const result = await discoverCustomModels({
        protocol: editing.protocol,
        baseUrl: editing.baseUrl.trim(),
        apiKey: key,
      });
      if (!result || typeof result !== 'object') {
        setDiscoveredModels([]);
        setError('后端返回数据异常，请确认已重启最新 nocterm-server');
        return;
      }
      if (!result.ok) {
        setDiscoveredModels([]);
        setError(result.message || '无法获取模型列表，请手动填写模型名称');
        return;
      }
      const models = Array.isArray(result.models) ? result.models : [];
      setDiscoveredModels(models);
      if (models.length > 0) {
        // 拉取成功后模型框切换为下拉；当前值无效则预选第一项，之后可随时点开换
        setEditing((prev) => {
          if (!prev) return prev;
          const stillValid = models.some((m) => m.id === prev.modelId);
          if (stillValid) return prev;
          const first = models[0];
          const label = first.name?.trim() || first.id;
          const displayName = prev.displayName.trim() ? prev.displayName : label;
          return { ...prev, modelId: first.id, displayName };
        });
        flash(`已获取 ${models.length} 个模型，可随时点模型框切换`);
      } else {
        flash(result.message || '连接成功，请手动填写模型名称');
      }
    } catch (err) {
      setDiscoveredModels([]);
      setError(formatApiError(err, '获取模型列表失败'));
    } finally {
      setDiscovering(false);
    }
  };

  const remove = async (profileId: string) => {
    setBusy(true);
    setError(null);
    setConfirmDeleteId(null);
    try {
      await deleteAiModelProfile(profileId);
      if (customProfileIdFromSelection(model) === profileId) {
        const fallback =
          platformModels.find((item) => item.isDefault)?.modelKey ?? platformModels[0]?.modelKey;
        if (fallback) setModel(fallback);
      }
      if (editing?.profileId === profileId) closeEditor();
      await loadCustomModels();
      flash('已删除');
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    } finally {
      setBusy(false);
    }
  };

  const deleteTargetName =
    customModels.find((item) => item.profileId === confirmDeleteId)?.displayName?.trim() ||
    '该模型';

  return (
    <div className={styles.aiPage}>
      <SettingSection>
        <SettingRow name="平台模型" desc="服务端提供，可下拉查看；用哪个在 AI 面板选择。">
          <SelectControl
            value={platformOptions[0]?.value ?? 'none'}
            onChange={() => undefined}
            buttonLabel={platformBrowseLabel}
            browseOnly
            ariaLabel="查看平台模型"
            wide
            options={
              platformOptions.length > 0
                ? platformOptions
                : [
                    {
                      value: 'none',
                      label: platformBrowseLabel,
                      disabled: true,
                    },
                  ]
            }
          />
        </SettingRow>
      </SettingSection>

      <section className={styles.aiCard}>
        <div className={styles.aiCardHeader}>
          <div className={styles.aiCardHeaderCopy}>
            <h2 className={styles.aiCardTitle}>自定义模型</h2>
            <p className={styles.aiCardDesc}>
              {isTauriRuntime()
                ? '自行添加 API Key 或兼容端点，可加多个；Key 存本机钥匙串，请求时经本地后端转发。'
                : '自定义模型仅在桌面客户端可用。'}
            </p>
          </div>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={startCreate}
            disabled={!isTauriRuntime() || busy}
          >
            <span className={styles.secondaryButtonIcon} aria-hidden="true">
              +
            </span>
            添加
          </button>
        </div>

        {customModelsError ? (
          <div className={styles.aiCardBanner} role="alert">
            <span className={styles.aiCardBannerText}>加载失败：{customModelsError}</span>
            <button
              type="button"
              className={styles.aiCardBannerAction}
              onClick={() => void loadCustomModels()}
              disabled={busy}
            >
              重试
            </button>
          </div>
        ) : null}

        {customModels.length === 0 ? (
          <div className={styles.aiEmptyState}>
            <div className={styles.aiEmptyIcon} aria-hidden="true">
              🔑
            </div>
            <div className={styles.aiEmptyTitle}>
              {customModelsError ? '暂时无法加载自定义模型' : '还没有自定义模型'}
            </div>
            <p className={styles.aiEmptyText}>
              {customModelsError
                ? '可点击上方重试；网络或本机存储恢复后即可继续管理。'
                : '需要自带 Key 或网关时再添加，可添加多个。'}
            </p>
            {!customModelsError ? (
              <button
                type="button"
                className={styles.primaryButton}
                onClick={startCreate}
                disabled={!isTauriRuntime() || busy}
              >
                添加模型
              </button>
            ) : null}
          </div>
        ) : (
          <ul className={styles.aiModelList}>
            {customModels.map((item) => (
              <li key={item.profileId} className={styles.aiModelItem}>
                <div className={styles.aiModelMain}>
                  <div className={styles.aiModelIcon} aria-hidden="true">
                    {item.displayName.slice(0, 1).toUpperCase() || 'M'}
                  </div>
                  <div className={styles.aiModelCopy}>
                    <div className={styles.aiModelNameRow}>
                      <span className={styles.aiModelName}>{item.displayName}</span>
                      <span className={styles.aiTag}>{protocolLabel(item.protocol)}</span>
                      {item.hasApiKey ? (
                        <span className={`${styles.aiTag} ${styles.aiTagOk}`}>已配置 Key</span>
                      ) : (
                        <span className={`${styles.aiTag} ${styles.aiTagWarn}`}>未配置 Key</span>
                      )}
                    </div>
                    <div className={styles.aiModelMeta}>
                      <span className={styles.aiMono}>{item.modelId}</span>
                      <span className={styles.aiDot} aria-hidden="true">
                        ·
                      </span>
                      <span className={styles.aiUrl} title={item.baseUrl}>
                        {item.baseUrl}
                      </span>
                    </div>
                  </div>
                </div>
                <div className={styles.aiModelActions}>
                  <button
                    type="button"
                    className={styles.ghostButton}
                    onClick={() => startEdit(item)}
                    disabled={busy}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className={styles.ghostButtonDanger}
                    onClick={() => setConfirmDeleteId(item.profileId)}
                    disabled={busy}
                  >
                    删除
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 列表页提示：仅弹窗关闭时显示，避免被遮罩挡住 */}
      {!editing && (error || message) && (
        <p className={error ? styles.aiError : styles.aiMessage} role="status">
          {error || message}
        </p>
      )}

      <p className={styles.aiPrivacy}>
        平台模型由服务端提供；自定义 Key 保存在本机钥匙串，仅在发现模型或对话时附加到本地后端请求。
      </p>

      {editing && (
        <div className={styles.modalRoot} role="presentation">
          <div className={styles.modalBackdrop} aria-hidden="true" />
          <div
            className={styles.modalPanel}
            role="dialog"
            aria-modal="true"
            aria-labelledby="ai-model-editor-title"
          >
            {/* 顶栏固定 */}
            <div className={styles.modalHeader}>
              <div>
                <h3 id="ai-model-editor-title" className={styles.modalTitle}>
                  {isNew ? '添加模型' : '编辑模型'}
                </h3>
                <p className={styles.modalDesc}>
                  先填连接信息，点「获取模型」后模型框变为下拉，可随时切换。点遮罩不会关闭。
                </p>
              </div>
              <button type="button" className={styles.modalClose} onClick={() => closeEditor()}>
                ×
              </button>
            </div>

            {/* 连接区固定，不随列表滚动 */}
            <div className={styles.modalConnect}>
              <div className={styles.connectStack}>
                <label className={styles.aiField}>
                  <span>显示名称</span>
                  <input
                    value={editing.displayName}
                    onChange={(e) => setEditing({ ...editing, displayName: e.target.value })}
                    placeholder="例如 DeepSeek / 公司网关"
                    autoFocus
                  />
                </label>

                <div className={styles.aiField}>
                  <span>协议</span>
                  <SelectControl
                    value={(editing.protocol as AiModelProtocol) || 'openai_compatible'}
                    onChange={onProtocolChange}
                    ariaLabel="协议"
                    menuAlign="left"
                    options={PROTOCOL_OPTIONS}
                  />
                </div>

                <label className={styles.aiField}>
                  <span>Base URL</span>
                  <input
                    value={editing.baseUrl}
                    onChange={(e) => {
                      setEditing({ ...editing, baseUrl: e.target.value });
                      setDiscoveredModels([]);
                    }}
                    placeholder={
                      PROTOCOL_BASE_URL_PLACEHOLDER[
                        (editing.protocol as AiModelProtocol) || 'openai_compatible'
                      ]
                    }
                    spellCheck={false}
                  />
                </label>

                <label className={styles.aiField}>
                  <span>API Key{editing.hasApiKey && !isNew ? '（可留空）' : ''}</span>
                  <div className={styles.secretInputWrap}>
                    <input
                      type={showApiKey ? 'text' : 'password'}
                      value={apiKeyDraft}
                      onChange={(e) => setApiKeyDraft(e.target.value)}
                      placeholder={editing.hasApiKey ? '••••••••' : 'sk-...'}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className={styles.secretToggle}
                      onClick={() => setShowApiKey((v) => !v)}
                      aria-label={showApiKey ? '隐藏 API Key' : '显示 API Key'}
                      title={showApiKey ? '隐藏密钥' : '显示密钥'}
                    >
                      {showApiKey ? (
                        <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.eyeIcon}>
                          <path d="M3 3l18 18" />
                          <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
                          <path d="M9.9 5.1A10.5 10.5 0 0 1 12 5c5 0 9.3 3.1 11 7.5a12.3 12.3 0 0 1-4.2 5.1" />
                          <path d="M6.1 6.1A12.3 12.3 0 0 0 1 12.5C2.7 16.9 7 20 12 20c1.3 0 2.6-.2 3.8-.7" />
                        </svg>
                      ) : (
                        <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.eyeIcon}>
                          <path d="M1 12.5C2.7 8.1 7 5 12 5s9.3 3.1 11 7.5c-1.7 4.4-6 7.5-11 7.5S2.7 16.9 1 12.5z" />
                          <circle cx="12" cy="12.5" r="3" />
                        </svg>
                      )}
                    </button>
                  </div>
                </label>
              </div>
            </div>

            {/* 未拉取：手输；拉取后：模型框本身就是下拉，随时点开切换 */}
            <div className={styles.modalModels}>
              <div className={`${styles.aiField} ${styles.modelIdField}`}>
                <span>模型</span>
                <div className={styles.modelIdRow}>
                  {discoveredModels.length > 0 ? (
                    <SelectControl
                      value={editing.modelId}
                      onChange={selectDiscoveredModel}
                      ariaLabel="选择模型"
                      menuAlign="left"
                      wide
                      options={discoveredModelOptions}
                    />
                  ) : (
                    <input
                      className={styles.modelIdInput}
                      value={editing.modelId}
                      onChange={(e) => setEditing({ ...editing, modelId: e.target.value })}
                      placeholder="例如 mimo-v2.5-pro"
                      spellCheck={false}
                    />
                  )}
                  <button
                    type="button"
                    className={styles.discoverButton}
                    onClick={() => void runDiscover()}
                    disabled={busy || discovering}
                  >
                    {discovering
                      ? '获取中…'
                      : discoveredModels.length > 0
                        ? '重新获取'
                        : '获取模型'}
                  </button>
                </div>
              </div>

              <p className={styles.formHint}>
                {discoveredModels.length > 0
                  ? '已加载列表：点模型框可随时切换；需要刷新时点「重新获取」。'
                  : '填好 Base URL 与 API Key 后点「获取模型」；也可直接手输模型名。'}
              </p>
            </div>

            {(error || message) && (
              <div
                className={`${styles.modalStatus} ${
                  error ? styles.modalStatusError : styles.modalStatusOk
                }`}
                role={error ? 'alert' : 'status'}
              >
                {error || message}
              </div>
            )}

            <div className={styles.modalFooter}>
              <button type="button" className={styles.ghostButton} onClick={() => closeEditor()}>
                取消
              </button>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={() => void save()}
                disabled={busy || discovering}
              >
                {busy ? '保存中…' : '保存'}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmDeleteId && (
        <div className={styles.modalRoot} role="presentation">
          <div className={styles.modalBackdrop} aria-hidden="true" />
          <div
            className={styles.confirmPanel}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="ai-delete-title"
            aria-describedby="ai-delete-desc"
          >
            <h3 id="ai-delete-title" className={styles.confirmTitle}>
              删除「{deleteTargetName}」？
            </h3>
            <p id="ai-delete-desc" className={styles.confirmDesc}>
              本机保存的 API Key 也会一并移除。
            </p>
            <div className={styles.confirmActions}>
              <button
                type="button"
                className={styles.ghostButton}
                onClick={() => setConfirmDeleteId(null)}
                disabled={busy}
              >
                取消
              </button>
              <button
                type="button"
                className={styles.dangerButton}
                onClick={() => void remove(confirmDeleteId)}
                disabled={busy}
              >
                {busy ? '删除中…' : '删除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ThemeSegment({ value, onChange }: { value: Theme; onChange: (theme: Theme) => void }) {
  const options: { value: Theme; label: string }[] = [
    { value: 'system', label: '跟随系统' },
    { value: 'light', label: '浅色' },
    { value: 'dark', label: '深色' },
  ];

  return (
    <div className={styles.segment} role="group" aria-label="应用主题">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={value === option.value ? styles.segmentActive : ''}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function SettingsView() {
  const [activeCategory, setActiveCategory] = useState<CategoryId>('appearance');
  const theme = useAppStore((state) => state.theme);
  const setTheme = useAppStore((state) => state.setTheme);
  const terminalFont = useAppStore((state) => state.terminalFont);
  const setTerminalFont = useAppStore((state) => state.setTerminalFont);
  const meta = CATEGORY_META[activeCategory];

  return (
    <div className={styles.page}>
      <aside className={styles.sidebar}>
        <div className={styles.sidebarHeader}>设置</div>
        <div className={styles.categoryList}>
          {CATEGORIES.map((category) => (
            <button
              key={category.id}
              type="button"
              className={`${styles.categoryItem} ${
                activeCategory === category.id ? styles.categoryActive : ''
              }`}
              onClick={() => setActiveCategory(category.id)}
            >
              <span className={styles.categoryCopy}>
                <span className={styles.categoryName}>{category.name}</span>
                <span className={styles.categoryDesc}>{category.desc}</span>
              </span>
            </button>
          ))}
        </div>
      </aside>

      <main className={styles.content}>
        <header className={styles.header}>
          <h1>{meta.title}</h1>
          <p>{meta.desc}</p>
        </header>

        {activeCategory === 'appearance' && (
          <SettingSection>
            <SettingRow name="主题" desc="设置应用界面的明暗模式。">
              <ThemeSegment value={theme} onChange={setTheme} />
            </SettingRow>
            <SettingRow name="终端字体" desc="设置终端会话内容使用的等宽字体。">
              <SelectControl
                value={terminalFont}
                ariaLabel="终端字体"
                onChange={setTerminalFont}
                options={[
                  { value: 'SF Mono', label: 'SF Mono' },
                  { value: 'JetBrains Mono', label: 'JetBrains Mono' },
                  { value: 'Fira Code', label: 'Fira Code' },
                ]}
              />
            </SettingRow>
          </SettingSection>
        )}

        {activeCategory === 'ai' && <AiModelsSettings />}

        {activeCategory === 'about' && (
          <section className={styles.aboutSection}>
            <div className={styles.aboutHero}>
              <img className={styles.appIcon} src={appIcon} alt="" aria-hidden="true" />
              <div className={styles.aboutCopy}>
                <div className={styles.aboutName}>Nocterm</div>
                <div className={styles.aboutVersion}>桌面客户端</div>
              </div>
            </div>

            <div className={styles.aboutRows}>
              <SettingRow name="软件版本" desc="当前安装的 Nocterm 版本。">
                <span className={styles.rowValue}>v0.1.0</span>
              </SettingRow>
              <SettingRow name="版本更新" desc="检查是否有可用的新版本。">
                <button className={styles.textButton} type="button">
                  检查更新
                </button>
              </SettingRow>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

export default SettingsView;
