import { useCallback, useEffect, useRef, useState, useImperativeHandle, forwardRef } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import type { TerminalSession } from './terminal-types';
import { useTerminalStore } from './terminal-store';
import { emit } from '../../shared/utils/event-bus';
import FloatingAIButton from './FloatingAIButton';
import styles from './Terminal.module.css';

export interface TerminalHandle {
  write: (data: string) => void;
}

interface TerminalProps {
  session: TerminalSession;
  /** WebSocket 发送函数，外部注入 */
  onSend: (data: string) => void;
  /** 终端大小变更回调 */
  onResize: (cols: number, rows: number) => void;
  /** 当前 Tab 是否活跃，非活跃 Tab 不监听键盘输入 */
  isActive: boolean;
}

/** 浮动按钮位置与待发送文本 */
interface FloatingState {
  x: number;
  y: number;
  text: string;
}

const Terminal = forwardRef<TerminalHandle, TerminalProps>(function Terminal(
  { session, onSend, onResize, isActive },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  // 用 ref 跟踪最新的回调，避免 useEffect 闭包捕获旧值
  const onSendRef = useRef(onSend);
  const onResizeRef = useRef(onResize);
  const isActiveRef = useRef(isActive);

  onSendRef.current = onSend;
  onResizeRef.current = onResize;
  isActiveRef.current = isActive;

  const [floating, setFloating] = useState<FloatingState | null>(null);

  const updateSize = useTerminalStore((s) => s.updateSize);

  // 通过 ref 暴露 write 函数
  useImperativeHandle(
    ref,
    () => ({
      write: (data: string) => {
        xtermRef.current?.write(data);
      },
    }),
    []
  );

  // 初始化 xterm
  useEffect(() => {
    if (!containerRef.current) return;

    const term = new XTerm({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: "'SF Mono', 'Fira Code', 'JetBrains Mono', monospace",
      theme: {
        background: '#ffffff',
        foreground: '#24292f',
        cursor: '#0969da',
        selectionBackground: '#ddf4ff',
      },
    });

    const fitAddon = new FitAddon();
    const webLinksAddon = new WebLinksAddon();

    term.loadAddon(fitAddon);
    term.loadAddon(webLinksAddon);
    term.open(containerRef.current);
    fitAddon.fit();

    xtermRef.current = term;
    fitAddonRef.current = fitAddon;

    // 同步初始尺寸
    updateSize(session.connectionId, term.cols, term.rows);
    onResizeRef.current(term.cols, term.rows);

    // 用户输入 → 仅活跃 Tab 才发送到 WebSocket
    // xterm 的键盘监听绑定在 document 上，多个实例同时挂载时
    // 非活跃 Tab 也会捕获键盘事件，导致输入被重复发送
    term.onData((data) => {
      if (isActiveRef.current) {
        onSendRef.current(data);
      }
    });

    return () => {
      term.dispose();
      xtermRef.current = null;
      fitAddonRef.current = null;
    };
  }, [session.connectionId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 自适应容器大小（仅在 cols/rows 真正变化时通知后端）
  useEffect(() => {
    let lastCols = 0;
    let lastRows = 0;

    const observer = new ResizeObserver(() => {
      fitAddonRef.current?.fit();
      const term = xtermRef.current;
      if (term && (term.cols !== lastCols || term.rows !== lastRows)) {
        lastCols = term.cols;
        lastRows = term.rows;
        updateSize(session.connectionId, term.cols, term.rows);
        onResizeRef.current(term.cols, term.rows);
      }
    });

    if (containerRef.current) {
      observer.observe(containerRef.current);
    }

    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 选中文本 → 显示浮动按钮（mouseup 时一次性触发，避免拖动过程中多次回调）
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isFloatingBtnTarget = (target: EventTarget | null): boolean =>
      target instanceof HTMLElement && !!target.closest('[data-nocterm-floating-btn]');

    const handleMouseUp = (e: MouseEvent) => {
      if (isFloatingBtnTarget(e.target)) return;
      const term = xtermRef.current;
      if (!term) return;
      const selection = term.getSelection();
      if (selection.trim()) {
        const rect = container.getBoundingClientRect();
        setFloating({
          x: e.clientX - rect.left + 8,
          y: e.clientY - rect.top + 12,
          text: selection,
        });
      } else {
        setFloating(null);
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      // 在按钮上的 mousedown 由按钮自身阻止冒泡，这里收到的都是终端其他区域的按下
      if (isFloatingBtnTarget(e.target)) return;
      setFloating(null);
    };

    container.addEventListener('mouseup', handleMouseUp);
    container.addEventListener('mousedown', handleMouseDown);
    return () => {
      container.removeEventListener('mouseup', handleMouseUp);
      container.removeEventListener('mousedown', handleMouseDown);
    };
  }, []);

  // ESC 关闭浮动按钮
  useEffect(() => {
    if (!floating) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFloating(null);
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [floating]);

  const handleSendToAi = useCallback(() => {
    if (!floating) return;
    emit('terminal:send-to-ai', floating.text);
    setFloating(null);
    xtermRef.current?.clearSelection();
  }, [floating]);

  return (
    <div ref={containerRef} className={styles.terminal}>
      {floating && <FloatingAIButton x={floating.x} y={floating.y} onClick={handleSendToAi} />}
    </div>
  );
});

export default Terminal;
