import { memo, useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import Markdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { useAiStore } from './ai-store';
import { useTerminalStore } from '../terminal/terminal-store';
import ToolCallBlock from './ToolCallBlock';
import type { AiMessage, ToolConfirmAction } from './ai-types';
import styles from './ChatMessages.module.css';

interface ChatMessagesProps {
  onToolAction?: (toolCallId: string, action: ToolConfirmAction) => void;
}

type ApplyFixStatus = 'copied' | 'missing-terminal' | 'copy-failed';

/** 格式化时间 */
function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

/** 提取纯文本 */
function getTextContent(message: AiMessage): string {
  return message.content.map((p) => ('text' in p ? p.text : '[图片]')).join('');
}

/** 复制文本到剪贴板 */
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** 代码块头部（Cursor 风格） */
function CodeHeader({
  lang,
  code,
  onApplyFix,
}: {
  lang: string;
  code: string;
  onApplyFix?: (code: string) => Promise<ApplyFixStatus>;
}) {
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

/** Markdown 代码块渲染器（Cursor 风格） */
function createMarkdownComponents(onApplyFix?: (code: string) => Promise<ApplyFixStatus>) {
  return {
    code({ className, children, ...props }: React.HTMLAttributes<HTMLElement>) {
      const match = /language-(\w+)/.exec(className ?? '');
      const codeStr = String(children).replace(/\n$/, '');
      if (match) {
        const lang = match[1];
        return (
          <div className={styles.codeBlockWrapper}>
            <CodeHeader lang={lang} code={codeStr} onApplyFix={onApplyFix} />
            <div className={styles.codeBody}>
              <SyntaxHighlighter style={oneDark} language={lang} PreTag="div">
                {codeStr}
              </SyntaxHighlighter>
            </div>
          </div>
        );
      }
      return (
        <code className={styles.inlineCode} {...props}>
          {children}
        </code>
      );
    },
  };
}

/** 单条消息 */
const MessageItem = memo(function MessageItem({
  message,
  onToolAction,
  onApplyFix,
}: {
  message: AiMessage;
  onToolAction?: (toolCallId: string, action: ToolConfirmAction) => void;
  onApplyFix?: (code: string) => Promise<ApplyFixStatus>;
}) {
  const isUser = message.role === 'user';
  const isTool = message.role === 'tool';
  const name = isUser ? '你' : isTool ? '工具' : 'Nocterm';
  const text = getTextContent(message);
  const isStreaming = message.status === 'streaming';
  const isError = message.status === 'error';
  const showTyping = isStreaming && !text && !message.thinking;
  const hasThinking = !!message.thinking;
  const [thinkingOpen, setThinkingOpen] = useState(false);

  // 只在 onApplyFix 变化时重建 components
  const markdownComponents = createMarkdownComponents(onApplyFix);

  // 交错渲染：toolCalls 和 textChunks 按统一 order 排列
  const toolCalls = message.toolCalls ?? [];
  const streamChunks = message.streamChunks ?? [];
  const hasInterleave = toolCalls.length > 0;

  /** 构建交错列表（按 order 排序，相邻 text 合并） */
  const buildInterleavedItems = () => {
    const items: Array<
      | { type: 'text'; text: string; order: number }
      | { type: 'tool'; tc: (typeof toolCalls)[0]; order: number }
    > = [];

    // textChunks 转为 items
    for (const chunk of streamChunks) {
      items.push({ type: 'text', text: chunk.text, order: chunk.order });
    }

    // toolCalls 转为 items
    for (const tc of toolCalls) {
      items.push({ type: 'tool', tc, order: tc.order ?? 0 });
    }

    // 按 order 排序
    items.sort((a, b) => a.order - b.order);

    // 历史消息（无 streamChunks）：toolCalls 排前面，文本放最后
    if (streamChunks.length === 0 && text) {
      items.push({ type: 'text', text, order: Infinity });
    }

    // 合并相邻的 text 项，避免每个小 chunk 一个 div
    const merged: typeof items = [];
    for (const item of items) {
      const last = merged[merged.length - 1];
      if (last && last.type === 'text' && item.type === 'text') {
        last.text += item.text;
      } else {
        merged.push(item);
      }
    }
    return merged;
  };

  const interleavedItems = hasInterleave ? buildInterleavedItems() : null;

  return (
    <div
      className={clsx(styles.msg, isUser ? styles.user : styles.assistant, isError && styles.error)}
    >
      <div className={clsx(styles.avatar, isUser ? styles.avatarUser : styles.avatarAi)}>
        {isUser ? 'U' : isTool ? '🔧' : 'N'}
      </div>
      <div className={styles.body}>
        <div className={styles.name}>
          <span>{name}</span>
          <span className={styles.time}>{formatTime(message.createdAt)}</span>
        </div>
        {hasThinking && (
          <div className={styles.thinking}>
            <button
              className={styles.thinkingToggle}
              onClick={() => setThinkingOpen(!thinkingOpen)}
            >
              <span className={thinkingOpen ? styles.chevronOpen : styles.chevron}>▶</span>
              Thinking...
            </button>
            {thinkingOpen && <div className={styles.thinkingContent}>{message.thinking}</div>}
          </div>
        )}
        {interleavedItems ? (
          interleavedItems.map((item, idx) =>
            item.type === 'tool' ? (
              <ToolCallBlock
                key={item.tc.id}
                toolCall={item.tc}
                onAction={onToolAction ?? (() => {})}
              />
            ) : (
              <div key={`text-${idx}`} className={styles.content}>
                <Markdown components={markdownComponents}>{item.text}</Markdown>
              </div>
            )
          )
        ) : (
          <>
            {message.toolCalls?.map((tc) => (
              <ToolCallBlock key={tc.id} toolCall={tc} onAction={onToolAction ?? (() => {})} />
            ))}
            <div className={styles.content}>
              {showTyping ? (
                <div className={styles.typingDots}>
                  <span />
                  <span />
                  <span />
                </div>
              ) : isUser ? (
                <p>{text}</p>
              ) : (
                <Markdown components={markdownComponents}>
                  {isStreaming && text ? text + '▌' : text}
                </Markdown>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
});

/** 消息列表 */
function ChatMessages({ onToolAction }: ChatMessagesProps) {
  const messages = useAiStore((s) => s.messages);
  const activeId = useTerminalStore((s) => s.activeId);
  const containerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  // Apply Fix：当前版本先复制代码，由用户确认后粘贴执行。
  const handleApplyFix = useCallback(
    async (code: string): Promise<ApplyFixStatus> => {
      if (!activeId) {
        return 'missing-terminal';
      }
      const ok = await copyToClipboard(code);
      return ok ? 'copied' : 'copy-failed';
    },
    [activeId]
  );

  // 自动滚到底部：监听 DOM 变化，内容更新时自动滚动
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let userScrolledUp = false;

    const handleScroll = () => {
      const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 60;
      userScrolledUp = !atBottom;
    };

    container.addEventListener('scroll', handleScroll, { passive: true });

    const observer = new MutationObserver(() => {
      // 用户手动往上滚了就不强制拉回
      if (!userScrolledUp) {
        container.scrollTop = container.scrollHeight;
      }
    });

    observer.observe(container, { childList: true, subtree: true, characterData: true });

    return () => {
      observer.disconnect();
      container.removeEventListener('scroll', handleScroll);
    };
  }, []);

  return (
    <div ref={containerRef} className={styles.container}>
      {messages.length === 0 && (
        <div className={styles.empty}>
          <div className={styles.emptyIcon}>✦</div>
          <div className={styles.emptyText}>向 Nocterm 提问</div>
        </div>
      )}
      {messages.map((msg) => (
        <MessageItem
          key={msg.id}
          message={msg}
          onToolAction={onToolAction}
          onApplyFix={handleApplyFix}
        />
      ))}
      <div ref={bottomRef} />
    </div>
  );
}

export default ChatMessages;
