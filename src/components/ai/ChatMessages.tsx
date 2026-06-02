import { useEffect, useRef } from 'react';
import Markdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { useAiStore } from './ai-store';
import type { AiMessage } from './ai-types';
import styles from './ChatMessages.module.css';

/** 单条消息 */
function MessageItem({ message }: { message: AiMessage }) {
  const isUser = message.role === 'user';
  const isTool = message.role === 'tool';

  return (
    <div className={`${styles.message} ${isUser ? styles.user : styles.assistant}`}>
      {!isUser && !isTool && <div className={styles.avatar}>N</div>}
      {isTool && <div className={styles.avatar}>🔧</div>}
      <div className={styles.bubble}>
        {isUser ? (
          <div className={styles.userText}>
            {message.content.map((p) => ('text' in p ? p.text : '[图片]')).join('')}
          </div>
        ) : (
          <Markdown
            components={{
              code({ className, children, ...props }) {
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
            }}
          >
            {message.content.map((p) => ('text' in p ? p.text : '[图片]')).join('')}
          </Markdown>
        )}
      </div>
    </div>
  );
}

/** 打字指示器 */
function TypingIndicator() {
  return (
    <div className={`${styles.message} ${styles.assistant}`}>
      <div className={styles.avatar}>N</div>
      <div className={styles.bubble}>
        <div className={styles.typingDots}>
          <span />
          <span />
          <span />
        </div>
      </div>
    </div>
  );
}

/** 消息列表 */
function ChatMessages() {
  const messages = useAiStore((s) => s.messages);
  const isStreaming = useAiStore((s) => s.isStreaming);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isStreaming]);

  return (
    <div className={styles.container}>
      {messages.length === 0 && !isStreaming && (
        <div className={styles.empty}>
          <div className={styles.emptyIcon}>✦</div>
          <div className={styles.emptyText}>Ask Nocterm anything</div>
        </div>
      )}
      {messages.map((msg) => (
        <MessageItem key={msg.id} message={msg} />
      ))}
      {isStreaming && <TypingIndicator />}
      <div ref={bottomRef} />
    </div>
  );
}

export default ChatMessages;
