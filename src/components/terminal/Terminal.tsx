import { useEffect, useRef, useCallback } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import type { TerminalSession } from './terminal-types';
import { useTerminalStore } from './terminal-store';
import styles from './Terminal.module.css';

interface TerminalProps {
  session: TerminalSession;
  /** WebSocket 发送函数，外部注入 */
  onSend: (data: string) => void;
  /** 终端大小变更回调 */
  onResize: (cols: number, rows: number) => void;
}

function Terminal({ session, onSend, onResize }: TerminalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);

  const updateSize = useTerminalStore((s) => s.updateSize);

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
    onResize(term.cols, term.rows);

    // 用户输入 → 发送到服务端
    term.onData((data) => {
      onSend(data);
    });

    // 终端尺寸变更
    term.onResize(({ cols, rows }) => {
      updateSize(session.connectionId, cols, rows);
      onResize(cols, rows);
    });

    return () => {
      term.dispose();
      xtermRef.current = null;
      fitAddonRef.current = null;
    };
  }, [session.connectionId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 写入服务端输出
  const write = useCallback((data: string) => {
    xtermRef.current?.write(data);
  }, []);

  // 暴露 write 方法给父组件
  useEffect(() => {
    // 存储到 DOM 节点上，父组件可通过 ref 访问
    if (containerRef.current) {
      (
        containerRef.current as HTMLElement & { __xtermWrite?: (data: string) => void }
      ).__xtermWrite = write;
    }
  }, [write]);

  // 自适应容器大小
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      fitAddonRef.current?.fit();
    });

    if (containerRef.current) {
      observer.observe(containerRef.current);
    }

    return () => observer.disconnect();
  }, []);

  return <div ref={containerRef} className={styles.terminal} />;
}

export default Terminal;
