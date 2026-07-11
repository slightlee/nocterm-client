import { useCallback, useState } from 'react';
import clsx from 'clsx';
import SyntaxHighlighter from 'react-syntax-highlighter/dist/esm/prism-light';
import bash from 'react-syntax-highlighter/dist/esm/languages/prism/bash';
import css from 'react-syntax-highlighter/dist/esm/languages/prism/css';
import javascript from 'react-syntax-highlighter/dist/esm/languages/prism/javascript';
import json from 'react-syntax-highlighter/dist/esm/languages/prism/json';
import markup from 'react-syntax-highlighter/dist/esm/languages/prism/markup';
import typescript from 'react-syntax-highlighter/dist/esm/languages/prism/typescript';
import yaml from 'react-syntax-highlighter/dist/esm/languages/prism/yaml';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import type { ApplyFixStatus } from './ChatMarkdown';
import { copyToClipboard } from './chat-clipboard';
import styles from './ChatMessages.module.css';

SyntaxHighlighter.registerLanguage('bash', bash);
SyntaxHighlighter.registerLanguage('css', css);
SyntaxHighlighter.registerLanguage('html', markup);
SyntaxHighlighter.registerLanguage('javascript', javascript);
SyntaxHighlighter.registerLanguage('js', javascript);
SyntaxHighlighter.registerLanguage('json', json);
SyntaxHighlighter.registerLanguage('sh', bash);
SyntaxHighlighter.registerLanguage('shell', bash);
SyntaxHighlighter.registerLanguage('typescript', typescript);
SyntaxHighlighter.registerLanguage('ts', typescript);
SyntaxHighlighter.registerLanguage('tsx', typescript);
SyntaxHighlighter.registerLanguage('xml', markup);
SyntaxHighlighter.registerLanguage('yaml', yaml);
SyntaxHighlighter.registerLanguage('yml', yaml);

interface ChatCodeBlockProps {
  lang: string;
  code: string;
  onApplyFix?: (code: string) => Promise<ApplyFixStatus>;
}

function CodeHeader({ lang, code, onApplyFix }: ChatCodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const [applyStatus, setApplyStatus] = useState<ApplyFixStatus | null>(null);

  const handleCopy = useCallback(async () => {
    const ok = await copyToClipboard(code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  }, [code]);

  const handleApplyFix = useCallback(async () => {
    if (!onApplyFix) return;
    const status = await onApplyFix(code);
    setApplyStatus(status);
    setTimeout(() => setApplyStatus(null), 1500);
  }, [code, onApplyFix]);

  const applyLabel =
    applyStatus === 'copied'
      ? '✓ 已复制'
      : applyStatus === 'missing-terminal'
        ? '先打开终端'
        : applyStatus === 'copy-failed'
          ? '复制失败'
          : '▶ 应用';

  return (
    <div className={styles.codeHeader}>
      <span className={styles.codeLang}>{lang}</span>
      <div className={styles.codeActions}>
        <button
          className={clsx(styles.codeActionBtn, copied && styles.copied)}
          onClick={handleCopy}
        >
          {copied ? '✓ 已复制' : '📋 复制'}
        </button>
        {onApplyFix && (
          <button
            className={clsx(styles.codeActionBtn, styles.applyBtn, applyStatus && styles.copied)}
            onClick={handleApplyFix}
          >
            {applyLabel}
          </button>
        )}
      </div>
    </div>
  );
}

function ChatCodeBlock({ lang, code, onApplyFix }: ChatCodeBlockProps) {
  return (
    <div className={styles.codeBlockWrapper}>
      <CodeHeader lang={lang} code={code} onApplyFix={onApplyFix} />
      <div className={styles.codeBody}>
        <SyntaxHighlighter style={oneDark} language={lang} PreTag="div">
          {code}
        </SyntaxHighlighter>
      </div>
    </div>
  );
}

export default ChatCodeBlock;
