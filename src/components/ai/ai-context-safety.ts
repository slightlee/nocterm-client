import type { AiContextDraft } from './ai-types';

interface BuildTerminalContextOptions {
  selectedText?: string;
  maxChars: number;
}

interface RedactionResult {
  text: string;
  redacted: boolean;
}

const PRIVATE_KEY_PATTERN =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/g;
const SECRET_ASSIGNMENT_PATTERN =
  /\b(password|passwd|pwd|token|secret|api[_-]?key|access[_-]?key)\s*[:=]\s*["']?[^"'\s]+/gi;
const DATABASE_URL_PATTERN = /\b(?:postgres(?:ql)?|mysql|mongodb|redis):\/\/[^\s'"`]+/gi;

function redactSensitiveText(text: string): RedactionResult {
  let redacted = false;
  const replace = (pattern: RegExp, replacer: string | ((...args: string[]) => string)) => {
    const next = text.replace(pattern, (...args) => {
      redacted = true;
      return typeof replacer === 'function' ? replacer(...args) : replacer;
    });
    if (next !== text) {
      text = next;
    }
  };

  replace(PRIVATE_KEY_PATTERN, '[REDACTED_PRIVATE_KEY]');
  replace(BEARER_PATTERN, 'Bearer [REDACTED_TOKEN]');
  replace(SECRET_ASSIGNMENT_PATTERN, (_match, key: string) => `${key}=[REDACTED]`);
  replace(DATABASE_URL_PATTERN, '[REDACTED_DATABASE_URL]');

  return { text, redacted };
}

function trimToLimit(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) {
    return { text, truncated: false };
  }
  return {
    text: text.slice(text.length - maxChars),
    truncated: true,
  };
}

function joinContext(selectedText?: string): string {
  const parts: string[] = [];
  if (selectedText?.trim()) {
    parts.push(`[selected_terminal_text]\n${selectedText.trim()}`);
  }
  return parts.join('\n\n');
}

export function buildTerminalContext({
  selectedText,
  maxChars,
}: BuildTerminalContextOptions): AiContextDraft {
  const rawText = joinContext(selectedText);
  if (!rawText.trim()) {
    return {};
  }

  const redaction = redactSensitiveText(rawText);
  const trimmed = trimToLimit(redaction.text, maxChars);
  return {
    terminalOutput: trimmed.text,
    terminalOutputSource: 'selected',
    contextTruncated: trimmed.truncated,
    contextRedacted: redaction.redacted,
    contextMaxChars: maxChars,
  };
}
