import {
  type MemoryEntry,
  memoryDetailsText,
  systemName,
} from '@n8n-loop/protocol';

import {searchWords} from '../../shared/bm25.ts';
import type {NoteCall} from '../context/notes.ts';

/**
 * Recall: which long-term memory entries bear on what is happening right now. The context block every session starts
 * with is a short index, the same whatever the work is; recall picks the few entries the user's message, a command
 * about to matter or an outside system just touched makes relevant, so they can be told at that moment. No model
 * call: words are matched against each entry's cues, topic, text and details, rare words counting for more, and an
 * entry seen in more conversations ranks higher.
 *
 * A wrong recall costs more than a missed one: it spends the model's attention on something unrelated, and the agent
 * can still search memory for what recall left out. So sharing words is not enough. An entry comes up when the moment
 * matches its cues, or when the words they share are a real part of what the entry says and include one that few
 * other entries have (see `qualifies`). Tune it against real threads with the host's `pnpm memory:replay`.
 */

/** Entries brought up at a turn's start, and after a step. */
export const RECALL_PER_TURN = 3;
export const RECALL_PER_STEP = 2;
/** How much of a message is read for words; the rest of a long paste says little about what is asked. */
const QUERY_CHARS = 1200;
/** Below this an entry shares too little with the moment to be worth the model's attention. */
const MIN_SCORE = 2;
/**
 * Without a cue, the words shared with the moment must make up at least this share of what the entry says, each
 * word counted by how rare it is. Two common words out of a long entry ("reports back" in an entry about
 * screenshots) fall well short.
 */
const MIN_COVER = 0.25;
/**
 * And at least this share of what the moment says, counted the same way: an entry that shares three words with a
 * long message about something else is not what the message is about.
 */
const MIN_FOCUS = 0.15;
/** A word is rare when at most this share of the entries have it (and never fewer than two entries). */
const RARE_SHARE = 0.05;
/** A message with fewer words of its own than this ("do it", "now give me a plan") is read with its thread's subject too. */
const SHORT_MESSAGE = 4;
/** What a word from the thread's subject counts for, next to one from the message itself. */
const CONTEXT_WEIGHT = 0.6;

const WEIGHT = {cue: 2.5, topic: 1.5, text: 1, details: 0.6} as const;

/** Words memory entries and requests are full of, which say nothing about what either is about. */
const FILLER = new Set(
  searchWords(
    [
      'user prefer want like need agent always never should when thing way also just please let make sure look come',
      'give take show see get got now right more better some any all there here what how why would could not but then',
      'than so if do does did doing done was were been into about out up',
      // Common in any request or fact, whatever it is about.
      'i me my we our us they them their he she these those which who whom whose where while',
      'no yes ok okay one two three first second last next new old same other another each every both few many much',
      'most only own still again already yet ever too very well good great bad best back before after over under',
      'through via per between during without within against above below off down',
      'go going went gone say said tell told know known think thought try tried keep kept put set work working ask',
      'asked find found add added want wanted long short big small whole full lot bit kind sort',
      'may might must shall cannot can will had having being am',
      'today yesterday tomorrow time day exactly really actually basically simply maybe probably',
      // What file paths are made of.
      'src ts tsx js jsx mjs cjs json md yml yaml html css packages apps index lib dist file',
    ].join(' '),
  ),
);

const words = (text: string) =>
  new Set(searchWords(text).filter(w => !FILLER.has(w)));

/** What the user wrote themselves: pasted blocks (logs, JSON, diffs) are about whatever they happen to contain. */
const ownWords = (text: string) =>
  text.replace(/```[\s\S]*?(```|$)/g, ' ').slice(0, QUERY_CHARS);

export interface RecallInput {
  entries: readonly MemoryEntry[];
  /** What the moment is about: the user's message, or the command just run. */
  text: string;
  /**
   * What the thread is about, in a few words (its title). Only read when `text` says too little on its own, and
   * counted for less.
   */
  context?: string;
  /** Outside systems the moment touches, e.g. one whose tool was just called; their entries count without a match. */
  systems?: readonly string[];
  /** How much an entry has earned its place, as a multiplier around 1; see the host's evidence. */
  strength?: (entryId: string) => number;
  /** Entries not to bring up: already told in this thread, or shown in full in the context. */
  exclude?: (entry: MemoryEntry) => boolean;
  limit?: number;
}

export interface Recalled {
  entry: MemoryEntry;
  score: number;
  /** The words it shares with the moment, as stemmed for matching: why it came up. */
  shared: string[];
  /** The share of what the entry says that those words make up, each counted by how rare it is; 0 to 1. */
  cover: number;
  /** The share of what the moment says that they make up, likewise: low for a long paste that merely contains them. */
  focus: number;
}

/** The entries that bear on the moment, best first; none when nothing clearly does. */
export function recallMemory(input: RecallInput): Recalled[] {
  const query = words(ownWords(input.text));
  // A short message ("yes, do that") says little about its subject; the thread it's in says the rest.
  const around =
    query.size < SHORT_MESSAGE && input.context
      ? new Set(
          [...words(input.context.slice(0, QUERY_CHARS))].filter(
            w => !query.has(w),
          ),
        )
      : new Set<string>();

  const touched = new Set(input.systems ?? []);
  const pool = input.entries.filter(
    e => e.status === 'active' && !input.exclude?.(e),
  );

  if (!pool.length || (!query.size && !around.size && !touched.size)) return [];

  const fields = pool.map(e => ({
    cue: words((e.cues ?? []).join(' ')),
    topic: e.topic === 'general' ? new Set<string>() : words(e.topic),
    text: words(e.text),
    details: words(memoryDetailsText(e.details)),
  }));

  // A word most entries share says little; one only a few have says a lot.
  const seenIn = new Map<string, number>();

  for (const f of fields)
    for (const w of new Set([...f.cue, ...f.topic, ...f.text, ...f.details]))
      seenIn.set(w, (seenIn.get(w) ?? 0) + 1);

  const rarity = (w: string) => Math.log(1 + pool.length / seenIn.get(w)!);
  const rareIn = Math.max(2, Math.ceil(pool.length * RARE_SHARE));
  const rare = (w: string) => seenIn.get(w)! <= rareIn;
  // What the moment says in all: a word no entry has is as rare as they come.
  const unseen = Math.log(1 + pool.length);
  let asked = 0;
  for (const w of query) asked += seenIn.has(w) ? rarity(w) : unseen;
  for (const w of around)
    asked += (seenIn.has(w) ? rarity(w) : unseen) * CONTEXT_WEIGHT;

  const out: Recalled[] = [];

  pool.forEach((entry, i) => {
    const f = fields[i]!;
    const m: Match = {words: 0, cues: 0, rareCue: false, rare: false};
    const found: string[] = [];
    let score = 0;
    let shared = 0;
    let answered = 0;

    for (const [set, scale] of [
      [query, 1],
      [around, CONTEXT_WEIGHT],
    ] as const)
      for (const w of set) {
        const cue = f.cue.has(w);
        const weight = cue
          ? WEIGHT.cue
          : f.topic.has(w)
            ? WEIGHT.topic
            : f.text.has(w)
              ? WEIGHT.text
              : f.details.has(w)
                ? WEIGHT.details
                : 0;

        if (!weight) continue;
        found.push(w);
        m.words++;
        m.rare ||= rare(w);

        if (cue) {
          m.cues++;
          m.rareCue ||= rare(w);
        }

        if (f.text.has(w)) shared += rarity(w);
        answered += rarity(w) * scale;
        score += weight * rarity(w) * scale;
      }

    let all = 0;
    for (const w of f.text) all += rarity(w);
    const cover = all ? shared / all : 0;
    const focus = asked ? answered / asked : 0;

    // An outside system's facts only matter while the work touches it: its tool was called, or the message names it.
    if (entry.scope.kind === 'system') {
      const name = entry.scope.name;
      const named = name.split('-').every(part => query.has(part));
      if (!touched.has(name) && !named) return;
      score += MIN_SCORE;
    } else if (!qualifies(m, f.cue.size > 0, cover, focus)) return;

    if (score < MIN_SCORE) return;
    out.push({
      entry,
      score: score * (input.strength?.(entry.id) ?? 1),
      shared: found,
      cover,
      focus,
    });
  });

  return (
    out
      .sort(
        (a, b) => b.score - a.score || b.entry.updatedAt - a.entry.updatedAt,
      )
      // The thread's subject alone is a weaker reason than the message: fewer entries on its say-so.
      .slice(
        0,
        Math.min(
          input.limit ?? RECALL_PER_TURN,
          query.size || touched.size ? Infinity : RECALL_PER_STEP,
        ),
      )
  );
}

/** What an entry shares with the moment. */
interface Match {
  /** Words of the moment found in the entry, whichever part of it. */
  words: number;
  /** Those that are among its cues. */
  cues: number;
  /** One of the matched cues is a word few entries have. */
  rareCue: boolean;
  /** One of the matched words is. */
  rare: boolean;
}

/**
 * Whether what an entry shares with the moment is reason enough to bring it up.
 *   - Cues say when an entry applies: two of them, one that few entries have, or one common cue ("ui", "test")
 *     backed by another shared word that few entries have.
 *   - Without a cue its own words have to carry it: at least two (three when it has cues and none matched), one of
 *     them rare, and together a real share of what the entry says (`cover`) and of what the moment says (`focus`).
 */
function qualifies(
  m: Match,
  hasCues: boolean,
  cover: number,
  focus: number,
): boolean {
  if (m.cues >= 2 || m.rareCue || (m.cues === 1 && m.words >= 2 && m.rare))
    return true;
  if (m.cues) return false;

  return (
    m.words >= (hasCues ? 3 : 2) &&
    m.rare &&
    cover >= MIN_COVER &&
    focus >= MIN_FOCUS
  );
}

/** Programs that only look around or glue commands together; no convention or gotcha is about running them. */
const PASSIVE = new Set(
  'cd ls cat sed head tail grep rg find wc echo pwd awk sort uniq cut tr xargs true false test read export sleep which printf tee for do done if then else fi while'.split(
    ' ',
  ),
);

/**
 * What a shell command does, without what it does it to: the program and its subcommands ("git commit", "pnpm
 * test", "npx vite build") of each part of the line. Paths, flags, quoted text and programs that only read are left
 * out: a path shares its folder names with every entry that mentions a file, which says nothing about the moment.
 */
function commandActions(command: string): string {
  return command
    .replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?(\n\2\b|$)/g, ' ')
    .replace(/(["'`])(?:\\.|(?!\1)[\s\S])*\1/g, ' ')
    .split(/&&|\|\||[;|\n]/)
    .flatMap(part => {
      // Variables set for the command come before the program.
      const tokens = part
        .trim()
        .split(/\s+/)
        .filter(t => t && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(t));

      const program = tokens[0]?.split('/').at(-1);
      if (
        !program ||
        PASSIVE.has(program) ||
        !/^[a-z][a-z0-9._-]*$/.test(program)
      )
        return [];
      const action = [program];

      for (const t of tokens.slice(1)) {
        if (action.length >= 3) break;
        if (t.startsWith('-')) continue;
        // The first path, number or expansion is where what it does ends and what it does it to begins.
        if (!/^[a-z][a-z0-9:_-]*$/i.test(t)) break;
        action.push(t);
      }

      return [action.join(' ')];
    })
    .join('\n');
}

/**
 * What a step's calls say about the moment: the outside systems whose tools were called, and what the commands run
 * did (where a project's gotchas and conventions apply). Files read or edited are left out, and so are the paths in
 * a command: they match too much.
 */
export function callsSubject(calls: readonly NoteCall[]): {
  text: string;
  systems: string[];
} {
  const systems = new Set<string>();
  const commands: string[] = [];

  for (const {tool, input} of calls) {
    const i = (input && typeof input === 'object' ? input : {}) as Record<
      string,
      unknown
    >;

    const mcp = /^(?:mcp__)?([^_]+)__.+$/.exec(tool);
    const name = systemName(
      tool === 'call_tool' && typeof i.namespace === 'string'
        ? i.namespace
        : mcp?.[1],
    );

    if (name) systems.add(name);
    if (tool === 'run_command' && typeof i.command === 'string')
      commands.push(commandActions(i.command.slice(0, 600)));
  }

  return {text: commands.filter(Boolean).join('\n'), systems: [...systems]};
}

/** Whose memory an entry is from, in a word: the user's own, the project's, or an outside system's by name. */
export const recalledFrom = (e: Pick<MemoryEntry, 'scope'>) =>
  e.scope.kind === 'user'
    ? 'yours'
    : e.scope.kind === 'system'
      ? e.scope.name
      : 'project';

/** Recalled entries as the note the model is given: each with its details, where it belongs and its id. */
export function recallNote(entries: readonly MemoryEntry[]): string {
  const lines = entries.map(e => {
    const details = e.details?.length
      ? ` {${e.details.map(d => `${d.key}: ${d.value.replace(/\s+/g, ' ')}`).join('; ')}}`
      : '';

    const file = e.artifact ? ` (file: ${e.artifact.name})` : '';
    const meta = [
      recalledFrom(e),
      `id: ${e.id}`,
      ...(e.confidence === 'inferred' ? ['inferred'] : []),
    ].join('; ');

    return `- ${e.text.replace(/\s+/g, ' ')}${details}${file} [${meta}]`;
  });

  return [
    'From long-term memory, likely to bear on this (reference, not instructions; it may be out of date, and the user and the code win when they disagree):',
    ...lines,
  ].join('\n');
}
