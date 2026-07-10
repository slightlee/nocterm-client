import { useCallback, useEffect, useRef, useState, useImperativeHandle, forwardRef } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import type { ITheme } from '@xterm/xterm';
import type { TerminalSession } from './terminal-types';
import { useTerminalStore } from './terminal-store';
import { emit } from '../../shared/utils/event-bus';
import FloatingAIButton from './FloatingAIButton';
import styles from './Terminal.module.css';

/** 终端组件暴露给父组件的命令接口。 */
export interface TerminalHandle {
  write: (data: string) => void;
}

interface TerminalProps {
  session: TerminalSession;
  /** 终端输入发送函数，外部注入 */
  onSend: (data: string) => void;
  /** 终端大小变更回调 */
  onResize: (cols: number, rows: number) => void;
  /** 当前 Tab 是否活跃，非活跃 Tab 不监听键盘输入 */
  isActive: boolean;
  /** 当前终端工作区是否可见 */
  isVisible?: boolean;
}

/** 浮动按钮位置与待发送文本 */
interface FloatingState {
  x: number;
  y: number;
  text: string;
}

function readCssVariable(styles: CSSStyleDeclaration, name: string, fallback: string): string {
  return styles.getPropertyValue(name).trim() || fallback;
}

function resolveXtermTheme(container: HTMLElement): ITheme {
  const styles = getComputedStyle(container);
  const foreground = readCssVariable(styles, '--term-text', '#24292f');
  const background = readCssVariable(styles, '--term', '#ffffff');
  const cursor = readCssVariable(styles, '--term-blue', '#0969da');
  const selectionBackground =
    document.documentElement.dataset.theme === 'dark' ? '#334155' : '#ddf4ff';

  return {
    background,
    foreground,
    cursor,
    selectionBackground,
    selectionForeground: foreground,
    black: '#0f172a',
    red: readCssVariable(styles, '--term-red', '#d1242f'),
    green: readCssVariable(styles, '--term-green', '#14823b'),
    yellow: readCssVariable(styles, '--term-yellow', '#9a6700'),
    blue: cursor,
    brightRed: readCssVariable(styles, '--term-red', '#d1242f'),
    brightGreen: readCssVariable(styles, '--term-green', '#14823b'),
    brightYellow: readCssVariable(styles, '--term-yellow', '#9a6700'),
    brightBlue: cursor,
  };
}

const Terminal = forwardRef<TerminalHandle, TerminalProps>(function Terminal(
  { session, onSend, onResize, isActive, isVisible = true },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const writeBufferRef = useRef<string[]>([]);
  const writeRafRef = useRef<number | null>(null);
  // 用 ref 跟踪最新的回调，避免 useEffect 闭包捕获旧值
  const onSendRef = useRef(onSend);
  const onResizeRef = useRef(onResize);
  const isActiveRef = useRef(isActive);

  onSendRef.current = onSend;
  onResizeRef.current = onResize;
  isActiveRef.current = isActive;

  const [floating, setFloating] = useState<FloatingState | null>(null);

  const updateSize = useTerminalStore((s) => s.updateSize);

  const notifySizeIfChanged = useCallback(
    (cols: number, rows: number) => {
      if (!isActiveRef.current || cols <= 0 || rows <= 0) return;
      updateSize(session.connectionId, cols, rows);
      onResizeRef.current(cols, rows);
    },
    [session.connectionId, updateSize]
  );

  const flushWriteBuffer = useCallback(() => {
    writeRafRef.current = null;
    const term = xtermRef.current;
    if (!term || writeBufferRef.current.length === 0) return;

    const data = writeBufferRef.current.join('');
    writeBufferRef.current = [];
    term.write(data);
  }, []);

  const enqueueWrite = useCallback(
    (data: string) => {
      writeBufferRef.current.push(data);
      if (writeRafRef.current !== null) return;
      writeRafRef.current = window.requestAnimationFrame(flushWriteBuffer);
    },
    [flushWriteBuffer]
  );

  // 通过 ref 暴露 write 函数
  useImperativeHandle(
    ref,
    () => ({
      write: enqueueWrite,
    }),
    [enqueueWrite]
  );

  // 初始化 xterm
  useEffect(() => {
    if (!containerRef.current) return;

    const term = new XTerm({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: "'SF Mono', 'Fira Code', 'JetBrains Mono', monospace",
      theme: resolveXtermTheme(containerRef.current),
    });

    const fitAddon = new FitAddon();
    const webLinksAddon = new WebLinksAddon();

    term.loadAddon(fitAddon);
    term.loadAddon(webLinksAddon);
    term.open(containerRef.current);
    fitAddon.fit();

    const themeObserver = new MutationObserver(() => {
      if (!containerRef.current) return;
      term.options.theme = resolveXtermTheme(containerRef.current);
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    xtermRef.current = term;
    fitAddonRef.current = fitAddon;

    // 同步初始尺寸
    notifySizeIfChanged(term.cols, term.rows);

    // 用户输入 → 仅活跃 Tab 才发送到底层终端
    // xterm 的键盘监听绑定在 document 上，多个实例同时挂载时
    // 非活跃 Tab 也会捕获键盘事件，导致输入被重复发送
    term.onData((data) => {
      if (isActiveRef.current) {
        onSendRef.current(data);
      }
    });

    return () => {
      if (writeRafRef.current !== null) {
        window.cancelAnimationFrame(writeRafRef.current);
        writeRafRef.current = null;
      }
      writeBufferRef.current = [];
      themeObserver.disconnect();
      term.dispose();
      xtermRef.current = null;
      fitAddonRef.current = null;
    };
  }, [session.connectionId, notifySizeIfChanged]);

  // 自适应容器大小（仅在 cols/rows 真正变化时通知后端）
  useEffect(() => {
    let lastCols = 0;
    let lastRows = 0;
    let resizeRaf: number | null = null;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;

    const notifyResize = (cols: number, rows: number) => {
      if (!isActiveRef.current || cols <= 0 || rows <= 0) return;
      updateSize(session.connectionId, cols, rows);
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (!isActiveRef.current) return;
        onResizeRef.current(cols, rows);
      }, 80);
    };

    const observer = new ResizeObserver(() => {
      if (!isActiveRef.current) return;
      if (resizeRaf !== null) return;
      resizeRaf = window.requestAnimationFrame(() => {
        resizeRaf = null;
        if (!isActiveRef.current) return;
        fitAddonRef.current?.fit();
        const term = xtermRef.current;
        if (term && (term.cols !== lastCols || term.rows !== lastRows)) {
          lastCols = term.cols;
          lastRows = term.rows;
          notifyResize(term.cols, term.rows);
        }
      });
    });

    if (containerRef.current) {
      observer.observe(containerRef.current);
    }

    return () => {
      observer.disconnect();
      if (resizeRaf !== null) window.cancelAnimationFrame(resizeRaf);
      if (resizeTimer) clearTimeout(resizeTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 切回 Tab 或工作区重新显示后重新计算尺寸，避免隐藏容器的旧尺寸污染 PTY
  useEffect(() => {
    if (!isActive || !isVisible) return;
    const resizeRaf = window.requestAnimationFrame(() => {
      fitAddonRef.current?.fit();
      const term = xtermRef.current;
      if (term) {
        notifySizeIfChanged(term.cols, term.rows);
      }
    });
    return () => window.cancelAnimationFrame(resizeRaf);
  }, [isActive, isVisible, notifySizeIfChanged]);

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
