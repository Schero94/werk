import {CALL_TOOL, FIND_TOOLS, LOAD_SKILL} from '@rokura/protocol';
import type {ContextMessage} from '@rokura/protocol/host-api/types';

import type {Turn} from './use-thread-context';

/** A heading and its text inside a context block or reminder. */
export interface BlockSection {
  title: string;
  body: string;
}

/**
 * What Rokura added to a message: the context the conversation starts with, or a reminder of what changed. Notes are
 * a reminder's text outside sections (e.g. files the user changed, a nearly full context window).
 */
export interface Block {
  kind: 'context' | 'reminder';
  sections: BlockSection[];
  notes: string[];
  /** Characters, tags included. */
  chars: number;
}

const OPEN = /^<(context|system_reminder)>\n/;
const REPLACES =
  'Changed since earlier in this conversation; this replaces what was said before.';

/** The block a text part is, or null for anything the user or a tool wrote. */
export function parseBlock(text: string): Block | null {
  const open = OPEN.exec(text);
  if (!open) return null;
  const tag = open[1]!;
  const inner = text
    .slice(open[0].length)
    .replace(new RegExp(`\\n?</${tag}>\\s*$`), '');

  const sections: BlockSection[] = [];
  const notes: string[] = [];

  // Sections start at a top-level "# " heading; "## " belongs to the section above it.
  for (const chunk of inner.split(/\n(?=# )/)) {
    const heading = /^# (.+)\n?/.exec(chunk);

    if (heading) {
      sections.push({
        title: heading[1]!,
        body: chunk.slice(heading[0].length).trim(),
      });

      continue;
    }

    for (const note of chunk.split(/\n\n+/)) {
      const t = note.trim();
      if (t && t !== REPLACES) notes.push(t);
    }
  }

  return {
    kind: tag === 'context' ? 'context' : 'reminder',
    sections,
    notes,
    chars: text.length,
  };
}

/** A reminder ridden on a tool result: the result's own text, and the reminder after it. */
export function splitResult(text: string): {text: string; block: Block | null} {
  const at = text.lastIndexOf('\n\n<system_reminder>\n');
  if (at === -1) return {text, block: null};

  return {text: text.slice(0, at), block: parseBlock(text.slice(at + 2))};
}

/** The text parts of a message. */
function texts(message: ContextMessage): string[] {
  if (typeof message.content === 'string') return [message.content];

  return message.content.flatMap(p =>
    p.type === 'text' ? [String(p.text ?? '')] : [],
  );
}

/** What the user typed in a message, without the blocks Rokura added. */
export function typedText(message: ContextMessage): string {
  if (typeof message.content === 'string')
    return parseBlock(message.content) ? '' : message.content;

  return message.content
    .map(p =>
      p.type === 'text'
        ? parseBlock(String(p.text ?? ''))
          ? ''
          : String(p.text ?? '')
        : `[${p.type}]`,
    )
    .filter(Boolean)
    .join(' ');
}

/** Where a message sits: its turn, and the model call (step) it belongs to or follows. */
export interface Position {
  turn: number;
  /** 0 for the user's message, n for what the nth model call said or the results it got. */
  step: number;
}

function positions(
  messages: readonly ContextMessage[],
  turns: readonly Turn[],
): Position[] {
  const out: Position[] = [];
  let turn = -1;
  let step = 0;
  messages.forEach((m, i) => {
    const t = turns.findIndex(x => x.user === i);
    if (t !== -1) {
      turn = t;
      step = 0;
    } else if (m.role === 'assistant') step++;
    out.push({turn: Math.max(turn, 0), step});
  });

  return out;
}

/** Something that changed what the model had to work with, in the order it happened. */
export type Activity = Position & {message: number} & (
    | {kind: 'context'; block: Block}
    | {kind: 'reminder'; block: Block; onResult: boolean}
    | {
        kind: 'lookup';
        namespace?: string;
        tools: string[];
        query?: string;
        pattern?: string;
        ok?: boolean;
        /** What it returned: each tool, and whether with its full schema or only a line about it. */
        found: {namespace: string; tool: string; full: boolean}[];
      }
    | {kind: 'call'; namespace: string; tool: string; ok?: boolean}
    | {kind: 'skill'; name: string}
  );

/**
 * Every block Rokura added and every use of the catalog and skills, from the conversation itself, so it also covers
 * threads from before this page existed.
 */
export function activityOf(
  messages: readonly ContextMessage[],
  turns: readonly Turn[],
): Activity[] {
  const pos = positions(messages, turns);
  const results = new Map<string, {ok: boolean; text: string}>();

  for (const m of messages) {
    if (m.role !== 'tool' || typeof m.content === 'string') continue;

    for (const p of m.content) {
      if (p.type !== 'tool-result') continue;
      const out = p.output as {type?: string; value?: unknown} | undefined;
      const text = typeof out?.value === 'string' ? out.value : '';
      const failed =
        out?.type === 'execution-denied' || text.startsWith('Error: ');

      results.set(String(p.toolCallId), {ok: !failed, text});
    }
  }

  const out: Activity[] = [];
  messages.forEach((m, i) => {
    const at = {...pos[i]!, message: i};

    if (m.role === 'user') {
      for (const t of texts(m)) {
        const block = parseBlock(t);
        if (block?.kind === 'context')
          out.push({...at, kind: 'context', block});
        else if (block)
          out.push({...at, kind: 'reminder', block, onResult: false});
      }

      return;
    }

    if (typeof m.content === 'string') return;

    for (const p of m.content) {
      if (p.type === 'tool-call') {
        const input = (p.input ?? {}) as Record<string, unknown>;
        const result = results.get(String(p.toolCallId));
        const ok = result?.ok;
        const name = String(p.toolName);

        if (name === FIND_TOOLS) {
          out.push({
            ...at,
            kind: 'lookup',
            ...(typeof input.namespace === 'string'
              ? {namespace: input.namespace}
              : {}),
            tools: Array.isArray(input.tools) ? input.tools.map(String) : [],
            ...(typeof input.query === 'string' ? {query: input.query} : {}),
            ...(typeof input.pattern === 'string'
              ? {pattern: input.pattern}
              : {}),
            ...(ok === undefined ? {} : {ok}),
            found: result?.ok ? foundTools(result.text) : [],
          });
        } else if (
          name === CALL_TOOL &&
          typeof input.namespace === 'string' &&
          typeof input.tool === 'string'
        ) {
          out.push({
            ...at,
            kind: 'call',
            namespace: input.namespace,
            tool: bareTool(input.tool),
            ...(ok === undefined ? {} : {ok}),
          });
        } else if (
          name === LOAD_SKILL &&
          typeof input.name === 'string' &&
          !input.file
        ) {
          out.push({...at, kind: 'skill', name: input.name});
        }
      } else if (p.type === 'tool-result') {
        const out_ = p.output as {value?: unknown} | undefined;
        if (typeof out_?.value !== 'string') continue;
        const {block} = splitResult(out_.value);
        if (block) out.push({...at, kind: 'reminder', block, onResult: true});
      }
    }
  });

  return out;
}

/** A tool name as call_tool may get it, also as transcripts write MCP tools: `mcp__<server>__<tool>`. */
const bareTool = (name: string) => /^mcp__.+?__(.+)$/.exec(name)?.[1] ?? name;

/** How a deferred tool was used up to some point: when it was first looked up and called, and how often. */
export interface ToolUse {
  lookedUp?: Position;
  firstCall?: Position;
  calls: number;
  failed: number;
}

/** Each deferred tool's use, as `namespace/tool`, from the activity up to and including `turn`. */
export function toolUses(activity: readonly Activity[], turn: number) {
  const uses = new Map<string, ToolUse>();

  const get = (key: string) => {
    const u = uses.get(key) ?? {calls: 0, failed: 0};
    uses.set(key, u);

    return u;
  };

  for (const a of activity) {
    if (a.turn > turn) break;

    if (a.kind === 'call') {
      const u = get(`${a.namespace}/${a.tool}`);
      u.calls++;
      if (a.ok === false) u.failed++;
      u.firstCall ??= a;
    } else if (a.kind === 'lookup') {
      // Only a full schema counts as loaded; a one-line listing just told the model the tool exists.
      for (const f of a.found)
        if (f.full) get(`${f.namespace}/${f.tool}`).lookedUp ??= a;
    }
  }

  return uses;
}

/**
 * The tools a find_tools result gave, from its own layout: "# namespace", then "## tool" with a full schema, or
 * "- tool: …" when only listed. "## How to use …" is the namespace's instructions.
 */
function foundTools(
  text: string,
): {namespace: string; tool: string; full: boolean}[] {
  const found: {namespace: string; tool: string; full: boolean}[] = [];
  let namespace: string | null = null;

  for (const line of text.split('\n')) {
    const ns = /^# (\S+)$/.exec(line);

    if (ns) {
      namespace = ns[1]!;
      continue;
    }

    if (!namespace) continue;
    const full = /^## (\S+)$/.exec(line);
    if (full && !line.startsWith('## How to use '))
      found.push({namespace, tool: full[1]!, full: true});
    const brief = /^- ([^\s:]+)(?::|$)/.exec(line);
    if (brief) found.push({namespace, tool: brief[1]!, full: false});
  }

  return found;
}
