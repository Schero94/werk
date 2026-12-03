import type {ModelMessage} from 'ai';

const MAX_MESSAGE_SEARCH_CHARS = 32_000;

/**
 * Extracts plain searchable text from a single `ModelMessage` (user prompt, assistant text, tool calls & results)
 * while skipping system-injected `<context>` / `<system_reminder>` blocks so FTS matches real conversation content.
 */
export function extractMessageSearchText(message: ModelMessage): string {
  const parts: string[] = [];

  const push = (value: unknown) => {
    if (typeof value !== 'string') return;
    const cleaned = stripInjectedBlocks(value).trim();
    if (cleaned) parts.push(cleaned);
  };

  if (typeof message.content === 'string') {
    push(message.content);
  } else if (Array.isArray(message.content)) {
    for (const raw of message.content as readonly Record<string, unknown>[]) {
      const type = raw?.type;

      if (type === 'text' && typeof raw.text === 'string') {
        push(raw.text);
      } else if (type === 'tool-call') {
        const name = typeof raw.toolName === 'string' ? raw.toolName : '';
        const input = raw.input ?? raw.args;
        const inputText =
          typeof input === 'string'
            ? input
            : input !== undefined
              ? safeJson(input)
              : '';

        if (name || inputText) push(`${name} ${inputText}`);
      } else if (type === 'tool-result') {
        const name = typeof raw.toolName === 'string' ? raw.toolName : '';
        const output = raw.output ?? raw.result;
        const outText = extractToolOutput(output);
        if (name || outText) push(`${name} ${outText}`);
      }
    }
  }

  const joined = parts.join('\n').replace(/\s+/g, ' ').trim();

  return joined.length > MAX_MESSAGE_SEARCH_CHARS
    ? joined.slice(0, MAX_MESSAGE_SEARCH_CHARS)
    : joined;
}

function stripInjectedBlocks(text: string): string {
  return text
    .replace(/<context>[\s\S]*?<\/context>/g, ' ')
    .replace(/<system_reminder>[\s\S]*?<\/system_reminder>/g, ' ');
}

function extractToolOutput(output: unknown): string {
  if (typeof output === 'string') return output;
  if (!output || typeof output !== 'object') return '';
  const obj = output as Record<string, unknown>;
  if (typeof obj.value === 'string') return obj.value;

  if (Array.isArray(obj.value)) {
    return obj.value
      .map(item =>
        item &&
        typeof item === 'object' &&
        typeof (item as Record<string, unknown>).text === 'string'
          ? ((item as Record<string, unknown>).text as string)
          : '',
      )
      .filter(Boolean)
      .join('\n');
  }

  return safeJson(output);
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

/**
 * Builds a Postgres `to_tsquery('english', ...)` OR query from a free-text query string for fallback when strict
 * `websearch_to_tsquery('english', ...)` returns 0 hits (e.g. hyphenated identifiers or terms split across turns).
 */
export function buildOrTsQuery(query: string): string | null {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .map(t => t.trim())
    .filter(t => t.length >= 2);

  const unique = [...new Set(tokens)].slice(0, 16);
  if (unique.length === 0) return null;

  return unique.join(' | ');
}

export interface ThreadSearchOptions {
  /** Free-text query. When omitted, returns recent matching threads filtered by `threadIds`. */
  query?: string;
  /** Restrict search to these thread ids (e.g. already filtered by project/date). */
  threadIds?: readonly string[];
  limit?: number;
}

export interface ThreadSearchHit {
  threadId: string;
  idx: number;
  snippet: string;
  rank: number;
}
