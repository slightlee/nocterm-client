import { lazy, Suspense } from 'react';
import Markdown from 'react-markdown';
import styles from './ChatMessages.module.css';

export type ApplyFixStatus = 'copied' | 'missing-terminal' | 'copy-failed';

interface ChatMarkdownProps {
  text: string;
  onApplyFix?: (code: string) => Promise<ApplyFixStatus>;
}

const ChatCodeBlock = lazy(() => import('./ChatCodeBlock'));

function createMarkdownComponents(onApplyFix?: (code: string) => Promise<ApplyFixStatus>) {
  return {
    code({ className, children, ...props }: React.HTMLAttributes<HTMLElement>) {
      const match = /language-(\w+)/.exec(className ?? '');
      const codeStr = String(children).replace(/\n$/, '');
      if (match) {
        const lang = match[1];
        return (
          <Suspense
            fallback={
              <pre>
                <code>{codeStr}</code>
              </pre>
            }
          >
            <ChatCodeBlock lang={lang} code={codeStr} onApplyFix={onApplyFix} />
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
}

function ChatMarkdown({ text, onApplyFix }: ChatMarkdownProps) {
  return <Markdown components={createMarkdownComponents(onApplyFix)}>{text}</Markdown>;
}

export default ChatMarkdown;
