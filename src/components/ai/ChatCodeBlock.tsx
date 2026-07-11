import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import clsx from 'clsx';
import SyntaxHighlighter from 'react-syntax-highlighter/dist/esm/prism-light';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { ensureChatPrismLanguagesRegistered } from './chat-prism-languages';
import { copyToClipboard } from './chat-clipboard';
import styles from './ChatMessages.module.css';

ensureChatPrismLanguagesRegistered();

/** 覆盖 Prism 主题自带的 pre/code 背景，避免 inline code 按行碎成灰块。 */
const HIGHLIGHTER_CUSTOM_STYLE: CSSProperties = {
  background: 'transparent',
  margin: 0,
  padding: 0,
  textShadow: 'none',
};

const HIGHLIGHTER_CODE_TAG_PROPS = {
  style: {
    background: 'transparent',
    textShadow: 'none',
    display: 'block',
  } satisfies CSSProperties,
};

type CopyStatus = 'idle' | 'copied' | 'failed';

interface ChatCodeBlockProps {
  lang: string;
  code: string;
}

function resolveCodeTheme(): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

/** 跟随 `data-theme`（含 system 映射后的结果）切换高亮主题。 */
function useCodeTheme() {
  const [theme, setTheme] = useState(resolveCodeTheme);

  useEffect(() => {
    const root = document.documentElement;
    const updateTheme = () => setTheme(resolveCodeTheme());
    const observer = new MutationObserver(updateTheme);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    updateTheme();
    return () => observer.disconnect();
  }, []);

  return theme;
}

function resolveCopyLabel(status: CopyStatus): string {
  if (status === 'copied') return '已复制';
  if (status === 'failed') return '复制失败';
  return '复制';
}

function CodeHeader({ lang, code }: ChatCodeBlockProps) {
  const [copyStatus, setCopyStatus] = useState<CopyStatus>('idle');
  const resetTimerRef = useRef<number | null>(null);

  const clearResetTimer = useCallback(() => {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearResetTimer, [clearResetTimer]);

  const flashCopyStatus = useCallback(
    (status: Exclude<CopyStatus, 'idle'>) => {
      setCopyStatus(status);
      clearResetTimer();
      resetTimerRef.current = window.setTimeout(() => {
        setCopyStatus('idle');
        resetTimerRef.current = null;
      }, 1500);
    },
    [clearResetTimer]
  );

  const handleCopy = useCallback(async () => {
    const ok = await copyToClipboard(code);
    flashCopyStatus(ok ? 'copied' : 'failed');
  }, [code, flashCopyStatus]);

  const label = resolveCopyLabel(copyStatus);

  return (
    <div className={styles.codeHeader}>
      <span className={styles.codeLang}>{lang}</span>
      <div className={styles.codeActions}>
        <button
          type="button"
          className={clsx(
            styles.codeActionBtn,
            copyStatus === 'copied' && styles.copied,
            copyStatus === 'failed' && styles.copyFailed
          )}
          title={label === '复制' ? '复制代码' : label}
          aria-label={label === '复制' ? '复制代码' : label}
          onClick={handleCopy}
        >
          <span className={styles.copyIcon} aria-hidden="true" />
          <span>{label}</span>
        </button>
      </div>
    </div>
  );
}

function ChatCodeBlock({ lang, code }: ChatCodeBlockProps) {
  const theme = useCodeTheme();

  return (
    <div className={styles.codeBlockWrapper}>
      <CodeHeader lang={lang} code={code} />
      <div className={styles.codeBody}>
        <SyntaxHighlighter
          style={theme === 'dark' ? oneDark : oneLight}
          language={lang}
          PreTag="div"
          customStyle={HIGHLIGHTER_CUSTOM_STYLE}
          codeTagProps={HIGHLIGHTER_CODE_TAG_PROPS}
        >
          {code}
        </SyntaxHighlighter>
      </div>
    </div>
  );
}

export default ChatCodeBlock;
