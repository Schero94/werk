import type {ModelMessage} from 'ai';
import {z} from 'zod';

import {turnStarts} from '../../intelligence/memory/marks.ts';
import {
  renderMessage,
  renderPart,
} from '../../intelligence/memory/transcript.ts';
import {errorMessage} from '../../shared/errors.ts';
import {safeCut, safeSlice} from '../../shared/text.ts';
import {
  clip,
  toolFromDef,
  fail,
  ok,
  type Tool,
  type ToolResult,
} from './tools/define-tool.ts';

const MAX_OUTPUT = 30_000;
const MAX_MATCHES = 50;

/** `read_history`: this thread's or another saved thread's full history, for details observations left out. */
export function historyTool(
  history: () => readonly ModelMessage[],
  loadThread?: (threadId: string) => Promise<readonly ModelMessage[] | null>,
): Tool {
  return toolFromDef({
    description:
      "Read this thread's earlier conversation in full, or another past thread's conversation by passing thread_id (e.g. from memory search). " +
      'Give one of: turn (1-based) for a whole turn, toolCallId for one tool call and its result, or search ' +
      '(a regular expression) to find the turns that mention something. Long turns and tool results come in pages; ' +
      'pass offset (a character position) to read on from where the last page ended.',
    concurrent: true,
    schema: z.object({
      thread_id: z
        .string()
        .optional()
        .describe(
          'Optional id of another thread to read (omit to read this thread).',
        ),
      turn: z.number().int().min(1).optional(),
      toolCallId: z.string().optional(),
      search: z.string().optional(),
      offset: z.number().int().min(0).optional(),
    }),
    async run({thread_id, turn, toolCallId, search, offset = 0}) {
      let messages: readonly ModelMessage[];

      if (thread_id) {
        if (!loadThread)
          return fail(
            'Reading other threads is not available in this session.',
          );
        const loaded = await loadThread(thread_id);
        if (!loaded) return fail(`Thread ${thread_id} was not found.`);
        messages = loaded;
      } else {
        messages = history();
      }

      if (turn !== undefined) return readTurn(messages, turn, offset);
      if (toolCallId) return readToolCall(messages, toolCallId, offset);
      if (search) return searchHistory(messages, search);

      // When thread_id is given with no selector, list a compact turn index so the caller can pick a turn.
      if (thread_id) return listTurns(messages, thread_id);

      return fail('Give turn, toolCallId or search.');
    },
  });
}

function listTurns(
  messages: readonly ModelMessage[],
  threadId: string,
): ToolResult {
  const starts = turnStarts(messages);
  if (starts.length === 0)
    return ok('Thread has no turns.', `Listed ${threadId}`);

  const lines = starts.map((start, i) => {
    const first = messages[start];
    const preview = first
      ? clip(renderMessage(first).replace(/\s+/g, ' ').trim(), 180)
      : '';

    return `turn ${i + 1}: ${preview}`;
  });

  return ok(
    `Thread ${threadId} (${starts.length} turns; pass turn=<n> to read one in full):\n${lines.join('\n')}`,
    `Listed ${starts.length} turns of ${threadId}`,
  );
}

/** `text` from `offset`, at most MAX_OUTPUT characters, saying where to read on when there's more. */
function page(text: string, offset: number, summary: string): ToolResult {
  if (offset >= text.length && offset > 0)
    return fail(
      `Offset ${offset} is past the end (${text.length} characters).`,
    );
  // Pages end between characters, so the next one, from `end`, starts on one too.
  const end = safeCut(text, offset + MAX_OUTPUT);
  const body = safeSlice(text, offset, end);
  if (end >= text.length) return ok(body, summary);
  const more = `\n… [${text.length - end} more characters; call again with offset ${end}]`;

  return ok(body + more, `${summary} (from ${offset})`);
}

function readTurn(
  messages: readonly ModelMessage[],
  turn: number,
  offset: number,
): ToolResult {
  const starts = turnStarts(messages);
  const start = starts[turn - 1];
  if (start === undefined) return fail(`There are ${starts.length} turns.`);
  const end = starts[turn] ?? messages.length;
  const text = messages
    .slice(start, end)
    .map(m => `[${m.role}]\n${renderMessage(m)}`)
    .join('\n\n');

  return page(text, offset, `Read turn ${turn}`);
}

function readToolCall(
  messages: readonly ModelMessage[],
  toolCallId: string,
  offset: number,
): ToolResult {
  const turnOf = turnFinder(messages);
  const found = messages.flatMap((m, i) => {
    if (typeof m.content === 'string') return [];
    const parts = (
      m.content as ({type: string; toolCallId?: string} & Record<
        string,
        unknown
      >)[]
    ).filter(p => p.toolCallId === toolCallId);

    return parts.map(p => `(turn ${turnOf(i)}) ${renderPart(p)}`);
  });

  if (!found.length) return fail(`No tool call with id ${toolCallId}.`);

  return page(found.join('\n\n'), offset, `Read tool call ${toolCallId}`);
}

function searchHistory(
  messages: readonly ModelMessage[],
  search: string,
): ToolResult {
  let re: RegExp;

  try {
    re = new RegExp(search, 'i');
  } catch (err) {
    return fail(`Invalid regular expression: ${errorMessage(err)}`);
  }

  const turnOf = turnFinder(messages);
  const hits: string[] = [];
  messages.forEach((m, i) => {
    for (const line of renderMessage(m).split('\n')) {
      if (hits.length >= MAX_MATCHES) return;
      if (re.test(line)) hits.push(`turn ${turnOf(i)}: ${clip(line, 300)}`);
    }
  });

  return ok(hits.join('\n') || 'No matches.', `Searched history for ${search}`);
}

/** The 1-based turn a message index belongs to. */
function turnFinder(messages: readonly ModelMessage[]) {
  const starts = turnStarts(messages);

  return (index: number) => starts.filter(s => s <= index).length;
}
