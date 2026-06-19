import { useState, useRef, useCallback, useEffect } from 'react';
import { on, off } from '../../shared/utils/event-bus';
import { useTerminalStore } from '../terminal/terminal-store';
import styles from './ChatInput.module.css';

/** 终端引用 */
interface TerminalReference {
  id: string;
  connectionId: string;
  connectionName: string;
  text: string;
  lineCount: number;
}

interface ChatInputProps {
  /** 发送回调 */
  onSend: (message: string) => void;
  /** 是否禁用（streaming 中） */
  disabled?: boolean;
}

function ChatInput({ onSend, disabled }: ChatInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [references, setReferences] = useState<TerminalReference[]>([]);
  const sessions = useTerminalStore((s) => s.sessions);

  // 监听终端选中文本事件，添加到引用列表
  useEffect(() => {
    const handleSendToAi = (text: unknown) => {
      if (typeof text !== 'string' || !text.trim()) return;

      // 获取当前活跃终端信息
      const activeId = useTerminalStore.getState().activeId;
      const session = sessions.find((s) => s.connectionId === activeId);
      const connectionName = session?.connectionName ?? 'Terminal';
      const lineCount = text.trim().split('\n').length;

      const ref: TerminalReference = {
        id: crypto.randomUUID(),
        connectionId: activeId ?? '',
        connectionName,
        text: text.trim(),
        lineCount,
      };

      setReferences((prev) => [...prev, ref]);
    };

    on('terminal:send-to-ai', handleSendToAi);
    return () => off('terminal:send-to-ai', handleSendToAi);
  }, [sessions]);

  // 删除引用
  const removeReference = useCallback((id: string) => {
    setReferences((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const handleSubmit = useCallback(() => {
    const userInput = textareaRef.current?.value.trim();
    if ((!userInput && references.length === 0) || disabled) return;

    // 拼接引用内容和用户输入
    const refText = references
      .map((r) => `[${r.connectionName} - ${r.lineCount} lines]\n${r.text}`)
      .join('\n\n');

    const message = refText
      ? userInput
        ? `${refText}\n\n${userInput}`
        : refText
      : (userInput ?? '');

    onSend(message);

    // 清空输入框和引用
    if (textareaRef.current) {
      textareaRef.current.value = '';
      textareaRef.current.style.height = 'auto';
    }
    setReferences([]);
  }, [onSend, disabled, references]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSubmit();
      }
    },
    [handleSubmit]
  );

  /** 自动调整高度 */
  const handleInput = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, []);

  return (
    <div className={styles.container}>
      <div className={styles.inputBox}>
        {/* 引用标签列表 */}
        {references.length > 0 && (
          <div className={styles.references}>
            {references.map((ref) => (
              <div key={ref.id} className={styles.refTag}>
                <span className={styles.refTagIcon}>⌨</span>
                <span className={styles.refTagText}>
                  {ref.connectionName}:{ref.lineCount}
                </span>
                <button
                  className={styles.refRemove}
                  onClick={() => removeReference(ref.id)}
                  title="Remove"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea
          ref={textareaRef}
          className={styles.input}
          placeholder="Ask Nocterm anything..."
          rows={1}
          disabled={disabled}
          onKeyDown={handleKeyDown}
          onInput={handleInput}
        />
        <div className={styles.controls}>
          <span className={styles.hint}>Enter to send, Shift+Enter for new line</span>
          <button
            className={styles.sendBtn}
            onClick={handleSubmit}
            disabled={disabled}
            title="Send"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="22" y1="2" x2="11" y2="13" />
              <polygon points="22 2 15 22 11 13 2 9 22 2" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}

export default ChatInput;
