import { useState, useRef, useCallback, useEffect } from 'react';
import { on, off } from '../../shared/utils/event-bus';
import { useTerminalStore } from '../terminal/terminal-store';
import { buildTerminalContext } from './ai-context-safety';
import type { AiContextDraft } from './ai-types';
import ModelSelector from './ModelSelector';
import styles from './ChatInput.module.css';

const SELECTED_CONTEXT_MAX_CHARS = 20000;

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
  onSend: (message: string, contextDraft?: AiContextDraft) => void;
  /** 停止当前流式输出 */
  onStop: () => void;
  /** 是否正在流式输出 */
  isStreaming: boolean;
  /** 输入区是否禁用 */
  disabled?: boolean;
  /** 禁用原因 */
  disabledReason?: string;
}

function ChatInput({
  onSend,
  onStop,
  isStreaming,
  disabled = false,
  disabledReason,
}: ChatInputProps) {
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
      const connectionName = session?.connectionName ?? '终端';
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
    if (disabled) return;

    const userInput = textareaRef.current?.value.trim();
    if (!userInput && references.length === 0) return;

    const selectedText = references
      .map((r) => `[${r.connectionName} - ${r.lineCount} 行]\n${r.text}`)
      .join('\n\n');
    const contextDraft = buildTerminalContext({
      selectedText,
      maxChars: SELECTED_CONTEXT_MAX_CHARS,
    });

    onSend(userInput || '请根据我提供的终端上下文进行分析。', contextDraft);

    // 清空输入框和引用
    if (textareaRef.current) {
      textareaRef.current.value = '';
      textareaRef.current.style.height = 'auto';
    }
    setReferences([]);
  }, [disabled, onSend, references]);

  const handlePrimaryAction = useCallback(() => {
    if (isStreaming) {
      onStop();
      return;
    }
    if (disabled) return;
    handleSubmit();
  }, [disabled, handleSubmit, isStreaming, onStop]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey && !isStreaming && !disabled) {
        e.preventDefault();
        handleSubmit();
      }
    },
    [disabled, handleSubmit, isStreaming]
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
                  title="移除"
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
          placeholder={disabled ? (disabledReason ?? 'AI 服务不可用') : '询问 Nocterm...'}
          rows={1}
          disabled={disabled}
          onKeyDown={handleKeyDown}
          onInput={handleInput}
        />
        <div className={styles.controls}>
          <div className={styles.controlsLeft}>
            <ModelSelector />
            <span className={styles.hint}>Enter 发送，Shift+Enter 换行</span>
          </div>
          <button
            className={styles.sendBtn}
            onClick={handlePrimaryAction}
            disabled={disabled && !isStreaming}
            title={
              isStreaming ? '停止生成' : disabled ? (disabledReason ?? 'AI 服务不可用') : '发送'
            }
          >
            {isStreaming ? (
              <span className={styles.stopIcon} aria-hidden="true" />
            ) : (
              <svg
                className={styles.sendIcon}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
              >
                <line x1="22" y1="2" x2="11" y2="13" />
                <polygon points="22 2 15 22 11 13 2 9 22 2" />
              </svg>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ChatInput;
