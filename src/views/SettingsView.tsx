import { useState } from 'react';
import { useAppStore, type Theme } from '../shared/store/useAppStore';
import appIcon from '../../src-tauri/icons/icon.png';
import styles from './SettingsView.module.css';

type CategoryId = 'appearance' | 'about';

interface Category {
  id: CategoryId;
  name: string;
  desc: string;
}

const CATEGORIES: Category[] = [
  { id: 'appearance', name: '外观', desc: '主题、终端字体' },
  { id: 'about', name: '关于', desc: '产品、版本' },
];

const CATEGORY_META: Record<CategoryId, { title: string; desc: string }> = {
  appearance: {
    title: '外观',
    desc: '调整 Nocterm 的基础显示偏好。',
  },
  about: {
    title: '关于',
    desc: '产品信息',
  },
};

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

function SelectControl<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
  ariaLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);

  return (
    <div
      className={styles.selectWrap}
      onBlur={(event) => {
        const nextFocus = event.relatedTarget;
        if (!(nextFocus instanceof Node) || !event.currentTarget.contains(nextFocus)) {
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        className={`${styles.selectButton} ${open ? styles.selectButtonOpen : ''}`}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span>{selected?.label ?? value}</span>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>

      {open && (
        <div className={styles.selectMenu} role="listbox" aria-label={ariaLabel}>
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={option.value === value}
              className={`${styles.selectOption} ${
                option.value === value ? styles.selectOptionActive : ''
              }`}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
            >
              {option.label}
            </button>
          ))}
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
