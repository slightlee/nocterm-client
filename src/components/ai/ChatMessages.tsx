import { lazy, memo, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { useAiStore } from './ai-store';
import { useTerminalStore } from '../terminal/terminal-store';
import ToolCallBlock from './ToolCallBlock';
import type { AiMessage, ToolConfirmAction } from './ai-types';
import type { ApplyFixStatus } from './ChatMarkdown';
import { copyToClipboard } from './chat-clipboard';
import styles from './ChatMessages.module.css';

interface ChatMessagesProps {
  onToolAction?: (toolCallId: string, action: ToolConfirmAction) => void;
}

const ChatMarkdown = lazy(() => import('./ChatMarkdown'));

/** 格式化时间 */
function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

/** 提取纯文本 */
function getTextContent(message: AiMessage): string {
  return message.content.map((p) => ('text' in p ? p.text : '[图片]')).join('');
}

function MarkdownContent({
  text,
  onApplyFix,
}: {
  text: string;
  onApplyFix?: (code: string) => Promise<ApplyFixStatus>;
}) {
  return (
    <Suspense fallback={<span className={styles.markdownFallback}>{text}</span>}>
      <ChatMarkdown text={text} onApplyFix={onApplyFix} />
    </Suspense>
  );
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
                <MarkdownContent text={item.text} onApplyFix={onApplyFix} />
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
                <MarkdownContent
                  text={isStreaming && text ? text + '▌' : text}
                  onApplyFix={onApplyFix}
                />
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
