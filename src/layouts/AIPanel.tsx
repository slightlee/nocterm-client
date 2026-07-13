import { useCallback, useMemo, useState } from 'react';
import { useResize } from '../shared/hooks/useResize';
import ResizeHandle from '../shared/components/ResizeHandle';
import ChatMessages from '../components/ai/ChatMessages';
import ChatInput from '../components/ai/ChatInput';
import SessionHistory from '../components/ai/SessionHistory';
import ContextBanner from '../components/ai/ContextBanner';
import { useAiChat } from '../components/ai/useAiChat';
import { useAiStore } from '../components/ai/ai-store';
import { BASE_URL } from '../shared/api/http-client';
import styles from './AIPanel.module.css';

interface AIPanelProps {
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  onWidthChange?: (width: number) => void;
}

function AIPanel({
  defaultWidth = 360,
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
  const { handleSend, handleStop, handleToolAction, isStreaming, activeConnection } = useAiChat();
  const platformModelsLoaded = useAiStore((s) => s.platformModelsLoaded);
  const platformModelsError = useAiStore((s) => s.platformModelsError);
  const loadPlatformModels = useAiStore((s) => s.loadPlatformModels);
  const loadCustomModels = useAiStore((s) => s.loadCustomModels);

  const serviceUnavailable = useMemo(
    () => platformModelsLoaded && !!platformModelsError,
    [platformModelsLoaded, platformModelsError]
  );

  const handleRetryService = useCallback(() => {
    void loadPlatformModels();
    void loadCustomModels();
  }, [loadPlatformModels, loadCustomModels]);

  const handleNewChat = useCallback(() => {
    useAiStore.getState().setActiveSession(null);
    setShowHistory(false);
  }, []);

  return (
    <aside className={styles.aiPanel} style={{ width }}>
      <ResizeHandle onMouseDown={handleMouseDown} onDoubleClick={resetWidth} />
      <div className={styles.inner}>
        {/* Header */}
        <div className={styles.header}>
          <div className={styles.headerTitle}>
            <img className={styles.logo} src="/assets/nocterm-agent.png" alt="" />
            <span className={styles.titleText}>Nocterm Agent</span>
          </div>
          <div className={styles.headerActions}>
            <button
              className={styles.headerBtn}
              title="历史会话"
              onClick={() => setShowHistory(!showHistory)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
            </button>
            <button className={styles.headerBtn} title="新建对话" onClick={handleNewChat}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
                <path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25z" />
                <path d="M20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" />
              </svg>
            </button>
          </div>
        </div>

        {/* Context Banner */}
        <ContextBanner connection={activeConnection} />

        {serviceUnavailable && (
          <div className={styles.serviceNotice} role="status">
            <div className={styles.serviceNoticeText}>
              <strong>AI 功能暂不可用</strong>
              <span>
                终端、连接和文件管理可正常使用。若要使用 AI 对话，请启动本地 AI
                服务，或在设置中配置服务地址。
              </span>
              <span className={styles.serviceEndpoint}>当前服务地址：{BASE_URL}</span>
            </div>
            <button className={styles.serviceRetryBtn} type="button" onClick={handleRetryService}>
              重新检测
            </button>
          </div>
        )}

        {/* Content: History or Chat */}
        {showHistory ? (
          <SessionHistory onClose={() => setShowHistory(false)} />
        ) : (
          <>
            <ChatMessages onToolAction={handleToolAction} />
            <ChatInput
              onSend={handleSend}
              onStop={handleStop}
              isStreaming={isStreaming}
              disabled={serviceUnavailable}
              disabledReason="AI 功能暂不可用，连接服务后可使用 AI 对话"
            />
          </>
        )}
      </div>
    </aside>
  );
}

export default AIPanel;
