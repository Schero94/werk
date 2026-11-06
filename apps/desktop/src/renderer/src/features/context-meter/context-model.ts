import type {ContextMessage} from '@rokura/protocol/host-api/types';

const OPEN = /^<(context|system_reminder)>\n/;

/** Whether a text part is a block Rokura added (the context the conversation starts with, or a reminder). */
function isBlock(text: string): boolean {
  return OPEN.test(text);
}

/** What the user typed in a message, without the blocks Rokura added. */
export function typedText(message: ContextMessage): string {
  if (typeof message.content === 'string')
    return isBlock(message.content) ? '' : message.content;

  return message.content
    .map(p =>
      p.type === 'text'
        ? isBlock(String(p.text ?? ''))
          ? ''
          : String(p.text ?? '')
        : `[${p.type}]`,
    )
    .filter(Boolean)
    .join(' ');
}

/** The model's own words in a message, without its tool calls. */
export function replyText(message: ContextMessage): string {
  if (typeof message.content === 'string') return message.content;

  return message.content
    .flatMap(p => (p.type === 'text' ? [String(p.text ?? '')] : []))
    .join('\n');
}

/** The tools a model reply called; a deferred tool run through call_tool by its own name. */
export function callsOf(message: ContextMessage): string[] {
  if (typeof message.content === 'string') return [];

  return message.content.flatMap((p): string[] => {
    if (p.type !== 'tool-call') return [];
    const input = (p as {input?: {tool?: unknown}}).input;

    return [
      p.toolName === 'call_tool' && typeof input?.tool === 'string'
        ? input.tool
        : String(p.toolName),
    ];
  });
}

export function json(value: unknown): string {
  return JSON.stringify(value, null, 2) ?? '';
}

/** Rough token count from characters, the same ~4 chars per token the context meter assumes. */
export function tokens(chars: number): number {
  return Math.round(chars / 4);
}

export function compact(n: number): string {
  if (n < 1000) return String(n);
  const k = n / 1000;

  return `${k >= 100 ? Math.round(k) : Math.round(k * 10) / 10}K`;
}

/** Whole percent of `total`, or "<1%" for a sliver that would otherwise read as nothing. */
export function percent(part: number, total: number): string {
  if (total <= 0) return '0%';
  const p = (part / total) * 100;

  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`;
}
