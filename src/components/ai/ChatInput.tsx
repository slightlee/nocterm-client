import { useRef, useCallback } from 'react';
import styles from './ChatInput.module.css';

interface ChatInputProps {
  /** 发送回调 */
  onSend: (message: string) => void;
  /** 是否禁用（streaming 中） */
  disabled?: boolean;
}

function ChatInput({ onSend, disabled }: ChatInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleSubmit = useCallback(() => {
    const value = textareaRef.current?.value.trim();
    if (!value || disabled) return;
    onSend(value);
    if (textareaRef.current) {
      textareaRef.current.value = '';
      textareaRef.current.style.height = 'auto';
    }
  }, [onSend, disabled]);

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
