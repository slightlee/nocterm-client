import { lazy, Suspense, type HTMLAttributes, type ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import styles from './ChatMessages.module.css';

interface ChatMarkdownProps {
  text: string;
}

const ChatCodeBlock = lazy(() => import('./ChatCodeBlock'));

const markdownComponents: Components = {
  code({ className, children, ...props }: HTMLAttributes<HTMLElement> & { children?: ReactNode }) {
    // 支持 c++、c#、objective-c 等 fence 语言名
    const match = /language-([\w+#.-]+)/.exec(className ?? '');
    const codeStr = String(children).replace(/\n$/, '');
    if (match) {
      const lang = match[1].toLowerCase();
      return (
        <Suspense
          fallback={
            <pre>
              <code>{codeStr}</code>
            </pre>
          }
        >
          <ChatCodeBlock lang={lang} code={codeStr} />
        </Suspense>
      );
    }
    return (
      <code className={styles.inlineCode} {...props}>
        {children}
      </code>
    );
  },
};

function ChatMarkdown({ text }: ChatMarkdownProps) {
  return <Markdown components={markdownComponents}>{text}</Markdown>;
}

export default ChatMarkdown;
