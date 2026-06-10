import { memo, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import Markdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { useAiStore } from './ai-store';
import type { AiMessage, ToolCall } from './ai-types';
import styles from './ChatMessages.module.css';

/** 格式化时间 */
function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

/** 提取纯文本 */
function getTextContent(message: AiMessage): string {
  return message.content.map((p) => ('text' in p ? p.text : '[图片]')).join('');
}

/** 工具状态 → CSS class 映射 */
const TOOL_STATUS_CLASS: Record<ToolCall['status'], string> = {
  pending: styles.toolPending,
  running: styles.toolPending,
  success: styles.toolSuccess,
  error: styles.toolError,
  rejected: styles.toolRejected,
};

/** Markdown 代码块渲染器（模块级常量，避免每次渲染重建） */
const markdownComponents = {
  code({ className, children, ...props }: React.HTMLAttributes<HTMLElement>) {
    const match = /language-(\w+)/.exec(className ?? '');
    const codeStr = String(children).replace(/\n$/, '');
    if (match) {
      return (
        <SyntaxHighlighter style={oneDark} language={match[1]} PreTag="div">
          {codeStr}
        </SyntaxHighlighter>
      );
    }
    return (
      <code className={styles.inlineCode} {...props}>
        {children}
      </code>
    );
  },
};

/** 结果折叠阈值（字符数） */
const COLLAPSE_THRESHOLD = 200;

/** 可折叠的工具结果 */
function CollapsibleResult({ content }: { content: string }) {
  const isLong = content.length > COLLAPSE_THRESHOLD;
  const [expanded, setExpanded] = useState(!isLong);

  if (!isLong) {
    return <pre className={styles.toolResult}>{content}</pre>;
  }

  return (
    <div className={styles.resultWrapper}>
      <button className={styles.resultToggle} onClick={() => setExpanded(!expanded)}>
        <span className={expanded ? styles.chevronOpen : styles.chevron}>▶</span>
        {expanded ? '收起' : `展开结果 (${content.length} 字符)`}
      </button>
      {expanded && <pre className={styles.toolResult}>{content}</pre>}
    </div>
  );
}

/** 单条消息 */
const MessageItem = memo(function MessageItem({ message }: { message: AiMessage }) {
  const isUser = message.role === 'user';
  const isTool = message.role === 'tool';
  const name = isUser ? 'You' : isTool ? 'Tool' : 'Nocterm';
  const text = getTextContent(message);
  const isStreaming = message.status === 'streaming';
  const isError = message.status === 'error';
  const showTyping = isStreaming && !text && !message.thinking;
  const hasThinking = !!message.thinking;
  const [thinkingOpen, setThinkingOpen] = useState(false);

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
        {message.toolCalls?.map((tc) => (
          <div key={tc.id} className={styles.toolCall}>
            <div className={styles.toolHeader}>
              <span className={styles.toolIcon}>🔧</span>
              <span className={styles.toolName}>{tc.name}</span>
              <span className={clsx(styles.toolStatus, TOOL_STATUS_CLASS[tc.status])}>
                {tc.status}
              </span>
            </div>
            {tc.result && <CollapsibleResult content={tc.result} />}
          </div>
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
            <Markdown components={markdownComponents}>{text}</Markdown>
          )}
        </div>
      </div>
    </div>
  );
});

/** 消息列表 */
function ChatMessages() {
  const messages = useAiStore((s) => s.messages);
  const containerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  // 自动滚到底部（用 scrollTop 替代 scrollIntoView，避免动画被打断导致跳动）
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // 用户手动往上滚了就不强制拉回
    const isAtBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 60;
    if (isAtBottom || messages.length <= 1) {
      requestAnimationFrame(() => {
        container.scrollTop = container.scrollHeight;
      });
    }
  }, [messages]);

  return (
    <div ref={containerRef} className={styles.container}>
      {messages.length === 0 && (
        <div className={styles.empty}>
          <div className={styles.emptyIcon}>✦</div>
          <div className={styles.emptyText}>Ask Nocterm anything</div>
        </div>
      )}
      {messages.map((msg) => (
        <MessageItem key={msg.id} message={msg} />
      ))}
      <div ref={bottomRef} />
    </div>
  );
}

export default ChatMessages;
