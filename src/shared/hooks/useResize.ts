import { useState, useCallback, useRef } from 'react';

interface UseResizeOptions {
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  /** 拖拽方向：right 表示向右拖拽增大宽度，left 表示向左拖拽增大宽度 */
  direction?: 'right' | 'left';
  onWidthChange?: (width: number) => void;
}

export function useResize({
  defaultWidth,
  minWidth,
  maxWidth,
  direction = 'right',
  onWidthChange,
}: UseResizeOptions) {
  const [width, setWidth] = useState(defaultWidth);
  const isDragging = useRef(false);

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      isDragging.current = true;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const startX = e.clientX;
      const startWidth = width;

      const handleMouseMove = (e: MouseEvent) => {
        if (!isDragging.current) return;
        const rawDelta = e.clientX - startX;
        const delta = direction === 'left' ? -rawDelta : rawDelta;
        const newWidth = Math.min(maxWidth, Math.max(minWidth, startWidth + delta));
        setWidth(newWidth);
        onWidthChange?.(newWidth);
      };

      const handleMouseUp = () => {
        isDragging.current = false;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
      };

      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    },
    [width, minWidth, maxWidth, direction, onWidthChange]
  );

  const resetWidth = useCallback(() => {
    setWidth(defaultWidth);
    onWidthChange?.(defaultWidth);
  }, [defaultWidth, onWidthChange]);

  return { width, handleMouseDown, resetWidth };
}
