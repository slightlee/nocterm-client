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
      <svg
        className={styles.icon}
        viewBox="0 0 24 24"
        width="12"
        height="12"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <line x1="22" y1="2" x2="11" y2="13" />
        <polygon points="22 2 15 22 11 13 2 9 22 2" />
      </svg>
      <span>Send to Nocterm</span>
    </button>
  );
}

export default FloatingAIButton;
