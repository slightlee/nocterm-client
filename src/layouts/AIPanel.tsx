import { useCallback, useState } from 'react';
import { useResize } from '../shared/hooks/useResize';
import ResizeHandle from '../shared/components/ResizeHandle';
import ChatMessages from '../components/ai/ChatMessages';
import ChatInput from '../components/ai/ChatInput';
import SessionHistory from '../components/ai/SessionHistory';
import { useAiStore } from '../components/ai/ai-store';
import { chatStream } from '../components/ai/ai-api';
import type { AiMessage, AiStreamChunk } from '../components/ai/ai-types';
import styles from './AIPanel.module.css';

interface AIPanelProps {
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  onWidthChange?: (width: number) => void;
}

function AIPanel({
  defaultWidth = 400,
  minWidth = 340,
  maxWidth = 600,
  onWidthChange,
}: AIPanelProps) {
  const { width, handleMouseDown, resetWidth } = useResize({
    defaultWidth,
    minWidth,
    maxWidth,
    direction: 'left',
    onWidthChange,
  });

  const [showHistory, setShowHistory] = useState(false);
  const isStreaming = useAiStore((s) => s.isStreaming);
  const activeSessionId = useAiStore((s) => s.activeSessionId);
  const model = useAiStore((s) => s.model);
  const addMessage = useAiStore((s) => s.addMessage);
  const updateMessage = useAiStore((s) => s.updateMessage);
  const setStreaming = useAiStore((s) => s.setStreaming);
  const addSession = useAiStore((s) => s.addSession);
  const initSession = useAiStore((s) => s.initSession);
  const setActiveSession = useAiStore((s) => s.setActiveSession);

  const handleNewChat = useCallback(() => {
    setActiveSession('');
    setShowHistory(false);
  }, [setActiveSession]);

  const handleSend = useCallback(
    (text: string) => {
      const userMessage: AiMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content: [{ type: 'text', text }],
        status: 'done',
        createdAt: Date.now(),
      };
      addMessage(userMessage);

      // 创建 AI 回复占位
      const aiMessageId = crypto.randomUUID();
      const aiMessage: AiMessage = {
        id: aiMessageId,
        role: 'assistant',
        content: [],
        status: 'streaming',
        createdAt: Date.now(),
      };
      addMessage(aiMessage);
      setStreaming(true);

      let fullText = '';
      let fullThinking = '';

      chatStream(
        {
          sessionId: activeSessionId || undefined,
          message: text,
          model,
        },
        (chunk: AiStreamChunk) => {
          if (chunk.type === 'thinking' && chunk.content) {
            fullThinking += chunk.content;
            updateMessage(aiMessageId, { thinking: fullThinking });
          } else if (chunk.type === 'text' && chunk.content) {
            fullText += chunk.content;
            updateMessage(aiMessageId, {
              content: [{ type: 'text', text: fullText }],
            });
          } else if (chunk.type === 'done') {
            updateMessage(aiMessageId, { status: 'done' });
            setStreaming(false);
            if (!activeSessionId && chunk.sessionId) {
              addSession({
                sessionId: chunk.sessionId,
                title: text.slice(0, 50),
                model,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              });
              initSession(chunk.sessionId);
            }
          } else if (chunk.type === 'error') {
            updateMessage(aiMessageId, {
              status: 'error',
              content: [{ type: 'text', text: chunk.content ?? '请求失败' }],
            });
            setStreaming(false);
          }
        }
      )
        .then(() => {
          if (useAiStore.getState().isStreaming) {
            updateMessage(aiMessageId, { status: 'done' });
            setStreaming(false);
          }
        })
        .catch(() => {
          updateMessage(aiMessageId, {
            status: 'error',
            content: [{ type: 'text', text: '请求失败' }],
          });
          setStreaming(false);
        });
    },
    [activeSessionId, addMessage, updateMessage, setStreaming, addSession, initSession, model]
  );

  return (
    <aside className={styles.aiPanel} style={{ width }}>
      <ResizeHandle onMouseDown={handleMouseDown} onDoubleClick={resetWidth} />
      <div className={styles.inner}>
        {/* Header */}
        <div className={styles.header}>
          <div className={styles.headerTitle}>
            <div className={styles.logo}>N</div>
            Nocterm
            <span className={styles.badge}>BETA</span>
          </div>
          <div className={styles.headerActions}>
            <button
              className={styles.headerBtn}
              title="History"
              onClick={() => setShowHistory(!showHistory)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
            </button>
            <button className={styles.headerBtn} title="New Chat" onClick={handleNewChat}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25z" />
                <path d="M20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" />
              </svg>
            </button>
          </div>
        </div>

        {/* Content: History or Chat */}
        {showHistory ? (
          <SessionHistory onClose={() => setShowHistory(false)} />
        ) : (
          <>
            <ChatMessages />
            <ChatInput onSend={handleSend} disabled={isStreaming} model={model} />
          </>
        )}
      </div>
    </aside>
  );
}

export default AIPanel;
