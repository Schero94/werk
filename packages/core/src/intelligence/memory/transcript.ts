import type {ModelMessage} from 'ai';

import {OUTPUT, PART, ROLE} from '../../shared/constants.ts';
import {safeSlice} from '../../shared/text.ts';
import {marksOf} from './marks.ts';

/** Most characters of one tool input or result in the Observer's transcript; read_history has the rest. */
const MAX_PART = 4_000;

/** How each role is labelled in a transcript. */
const ROLE_LABEL: Record<ModelMessage['role'], string> = {
  [ROLE.system]: 'System',
  [ROLE.user]: 'User',
  [ROLE.assistant]: 'Agent',
  [ROLE.tool]: 'Tool',
};

/**
 * Messages as the Observer reads them: grouped by date, each user message with the time it was sent, long tool
 * inputs and results clipped, the agent's reasoning left out.
 */
export function formatTranscript(messages: readonly ModelMessage[]): string {
  const blocks: string[] = [];
  let lastDate: string | undefined;

  for (const message of messages) {
    const {at, app} = marksOf(message);
    let time = '';

    if (at !== undefined) {
      const {date, clock} = dateAndTime(at);
      if (date !== lastDate) blocks.push(`Date: ${date}`);
      lastDate = date;
      time = ` (${clock})`;
    }

    // The app's own wording (a commit or continue prompt) is not something the user said.
    const who =
      app && message.role === ROLE.user
        ? `App, for the user (${app})`
        : ROLE_LABEL[message.role];

    blocks.push(
      `**${who}${time}:**\n${renderMessage(message, {maxPart: MAX_PART, reasoning: false})}`,
    );
  }

  return blocks.join('\n\n');
}

function dateAndTime(at: number) {
  const d = new Date(at);

  return {
    date: d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }),
    clock: d.toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit'}),
  };
}

interface RenderOptions {
  /** Clip tool inputs and results to this many characters. */
  maxPart?: number;
  /** Include the agent's reasoning. */
  reasoning?: boolean;
}

/** A message's content as plain text. */
export function renderMessage(
  message: ModelMessage,
  opts: RenderOptions = {},
): string {
  if (typeof message.content === 'string') return message.content;

  return (message.content as Part[])
    .map(part => renderPart(part, opts))
    .filter(Boolean)
    .join('\n');
}

type Part = {type: string} & Record<string, unknown>;

export function renderPart(
  part: Part,
  {maxPart = Number.POSITIVE_INFINITY, reasoning = true}: RenderOptions = {},
) {
  const clip = (s: string) =>
    s.length > maxPart ? `${safeSlice(s, 0, maxPart)}… [clipped]` : s;

  switch (part.type) {
    case PART.text:
      return String(part.text ?? '');
    case PART.reasoning:
      return reasoning ? String(part.text ?? '') : '';
    case PART.toolCall:
      return `Tool call ${part.toolName} (${part.toolCallId}): ${clip(JSON.stringify(part.input))}`;
    case PART.toolResult:
      return `Result of ${part.toolName} (${part.toolCallId}): ${clip(resultText(part.output))}`;
    case PART.image:
      return '[image]';
    case PART.file:
      return typeof part.filename === 'string'
        ? `[file: ${part.filename}]`
        : '[file]';
    default:
      return `[${part.type}]`;
  }
}

function resultText(output: unknown): string {
  const out = output as
    | {type?: string; value?: unknown; reason?: string}
    | undefined;

  switch (out?.type) {
    case OUTPUT.text:
    case OUTPUT.errorText:
      return String(out.value);
    case OUTPUT.executionDenied:
      return `Denied: ${out.reason ?? ''}`;
    case OUTPUT.content:
      return (out.value as {type: string; text?: string}[])
        .map(item => (item.type === PART.text ? (item.text ?? '') : '[image]'))
        .join('\n');
    default:
      return JSON.stringify(out?.value ?? out);
  }
}
