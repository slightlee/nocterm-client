import { useEffect, useRef, useImperativeHandle, forwardRef } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import type { TerminalSession } from './terminal-types';
import { useTerminalStore } from './terminal-store';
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
}

const Terminal = forwardRef<TerminalHandle, TerminalProps>(function Terminal(
  { session, onSend, onResize },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  // 用 ref 跟踪最新的回调，避免 useEffect 闭包捕获旧值
  const onSendRef = useRef(onSend);
  const onResizeRef = useRef(onResize);

  onSendRef.current = onSend;
  onResizeRef.current = onResize;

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
        background: '#0d1117',
        foreground: '#e6edf3',
        cursor: '#58a6ff',
        selectionBackground: '#264f78',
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

    // 用户输入 → 通过 ref 调用最新的 onSend
    term.onData((data) => {
      onSendRef.current(data);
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

  return <div ref={containerRef} className={styles.terminal} />;
});

export default Terminal;
