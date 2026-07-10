import styles from './FloatingAIButton.module.css';

interface FloatingAIButtonProps {
  /** 相对终端容器的横坐标 */
  x: number;
  /** 相对终端容器的纵坐标 */
  y: number;
  /** 点击发送回调 */
  onClick: () => void;
}

function FloatingAIButton({ x, y, onClick }: FloatingAIButtonProps) {
  return (
    <button
      type="button"
      data-nocterm-floating-btn
      className={styles.floatingBtn}
      style={{ left: x, top: y }}
      // 阻止按下时浏览器清除终端选区、阻止冒泡到 container 的 mousedown
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={onClick}
    >
      <span className={styles.mark} aria-hidden="true">
        ⌘K
      </span>
      <span>加入对话</span>
    </button>
  );
}

export default FloatingAIButton;
