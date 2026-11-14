/**
 * Replays recall over real threads: for every message the user sent, which memory entries today's scoring would have
 * brought up. Reads the app's data folder and writes nothing to it.
 *
 *   pnpm memory:replay                     the summary, and a sample of messages with what was recalled
 *   pnpm memory:replay --sample 60         a bigger sample (0 for none)
 *   pnpm memory:replay --app-text          also score messages the app wrote (retry, continue), to see what they add
 *   pnpm memory:replay --steps             the agent's commands and tool calls instead of the user's messages
 *   pnpm memory:replay --data <folder>     another data folder (default: the installed app's)
 *   pnpm memory:replay --out <file.jsonl>  every message with its recalls, one per line, for judging by hand
 *
 * What to read off it without labels: how many messages recall anything, and which entries come up for many
 * unrelated messages (an entry recalled in a third of all threads is matching on common words, not on its subject).
 */
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

import {callsSubject, RECALL_PER_STEP, recallMemory} from '@n8n-loop/core';
import type {CoreEvent, MemoryEntry} from '@n8n-loop/protocol';

import {strengthOf} from '../src/memory-watch/evidence';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);

const option = (name: string) => {
  const i = args.indexOf(`--${name}`);

  return i >= 0 ? args[i + 1] : undefined;
};

const dataDir =
  option('data') ??
  join(homedir(), 'Library', 'Application Support', 'n8n Loop');

const sampleSize = Number(option('sample') ?? 25);
const appText = flag('app-text');
const steps = flag('steps');

interface Workspace {
  projects: {
    id: string;
    name: string;
    sources?: {repo?: {remote?: string}}[];
  }[];
  threads: {id: string; projectId: string; title?: string}[];
}

const read = <T>(file: string, fallback: T): T => {
  try {
    return JSON.parse(readFileSync(join(dataDir, file), 'utf8')) as T;
  } catch {
    return fallback;
  }
};

if (!existsSync(join(dataDir, 'workspace.json'))) {
  console.error(`No workspace.json in ${dataDir}`);
  process.exit(1);
}

const workspace = read<Workspace>('workspace.json', {
  projects: [],
  threads: [],
});

const entries = read<{entries: MemoryEntry[]}>('memory/memory.json', {
  entries: [],
}).entries;

const tallies = read<{
  entries: Record<string, Parameters<typeof strengthOf>[0]>;
}>('memory/evidence.json', {entries: {}}).entries;

const now = Date.now();
const strength = (id: string) => strengthOf(tallies[id], now);

/** The entries a project's threads read: the user's, its repositories', its own, and every outside system's. */
function entriesFor(projectId: string): MemoryEntry[] {
  const remotes = new Set(
    (workspace.projects.find(p => p.id === projectId)?.sources ?? []).flatMap(
      s => (s.repo?.remote ? [s.repo.remote] : []),
    ),
  );

  return entries.filter(
    e =>
      e.scope.kind === 'user' ||
      e.scope.kind === 'system' ||
      (e.scope.kind === 'repo' && remotes.has(e.scope.remote)) ||
      (e.scope.kind === 'project' && e.scope.projectId === projectId),
  );
}

interface Row {
  thread: string;
  project: string;
  message: string;
  app: boolean;
  recalled: {
    id: string;
    text: string;
    score: number;
    shared: string[];
    cover: number;
    focus: number;
  }[];
}

const rows: Row[] = [];

for (const meta of workspace.threads) {
  const file = join('threads', `${meta.id}.json`);
  const events = read<{events?: CoreEvent[]}>(file, {}).events ?? [];
  const pool = entriesFor(meta.projectId);
  const project =
    workspace.projects.find(p => p.id === meta.projectId)?.name ?? '?';

  // As in a thread: an entry is told once, and what the context shows in full is never recalled.
  const told = new Set<string>();

  for (const event of events) {
    if (steps) {
      if (event.type !== 'tool.started') continue;
      const subject = callsSubject([{tool: event.tool, input: event.input}]);
      if (!subject.text && !subject.systems.length) continue;
      const recalled = recallMemory({
        entries: pool,
        ...subject,
        strength,
        exclude: e =>
          Boolean(e.pinned || e.core || e.kind === 'goal') || told.has(e.id),
        limit: RECALL_PER_STEP,
      });

      for (const r of recalled) told.add(r.entry.id);
      rows.push({
        thread: meta.id,
        project,
        message: subject.text || `(a tool of ${subject.systems.join(', ')})`,
        app: false,
        recalled: recalled.map(r => ({
          id: r.entry.id,
          text: r.entry.text,
          score: Math.round(r.score * 100) / 100,
          shared: r.shared,
          cover: Math.round(r.cover * 100) / 100,
          focus: Math.round(r.focus * 100) / 100,
        })),
      });

      continue;
    }

    if (event.type !== 'turn.started' && event.type !== 'turn.steered')
      continue;
    const app = event.type === 'turn.started' && Boolean(event.intent);
    if (app && !appText) continue;

    const recalled = recallMemory({
      entries: pool,
      text: event.text,
      context: meta.title ?? '',
      strength,
      exclude: e =>
        Boolean(e.pinned || e.core || e.kind === 'goal') || told.has(e.id),
    });

    for (const r of recalled) told.add(r.entry.id);
    rows.push({
      thread: meta.id,
      project,
      message: event.text,
      app,
      recalled: recalled.map(r => ({
        id: r.entry.id,
        text: r.entry.text,
        score: Math.round(r.score * 100) / 100,
        shared: r.shared,
        cover: Math.round(r.cover * 100) / 100,
        focus: Math.round(r.focus * 100) / 100,
      })),
    });
  }
}

const withRecall = rows.filter(r => r.recalled.length);
const threads = new Set(rows.map(r => r.thread));
const perEntry = new Map<string, {text: string; threads: Set<string>}>();

for (const r of withRecall)
  for (const e of r.recalled) {
    const t = perEntry.get(e.id) ?? {text: e.text, threads: new Set()};
    t.threads.add(r.thread);
    perEntry.set(e.id, t);
  }

const pct = (a: number, b: number) =>
  b ? `${Math.round((100 * a) / b)}%` : '-';

const short = (s: string, n: number) => {
  const one = s.replace(/\s+/g, ' ').trim();

  return one.length > n ? `${one.slice(0, n)}…` : one;
};

console.log(`Data: ${dataDir}`);
console.log(
  `${entries.filter(e => e.status === 'active').length} active entries (${entries.filter(e => e.cues?.length).length} with cues), ${threads.size} threads, ${rows.length} messages${appText ? ' (app-written included)' : ''}`,
);

console.log(
  `Messages that recalled something: ${withRecall.length} (${pct(withRecall.length, rows.length)}), ${withRecall.reduce((n, r) => n + r.recalled.length, 0)} recalls in all`,
);

console.log(
  `Entries ever recalled: ${perEntry.size} of ${entries.filter(e => e.status === 'active').length}`,
);

console.log(
  '\nRecalled in the most threads (many unrelated threads means it matches on common words):',
);

for (const [, t] of [...perEntry]
  .sort((a, b) => b[1].threads.size - a[1].threads.size)
  .slice(0, 12))
  console.log(
    `  ${String(t.threads.size).padStart(3)} threads (${pct(t.threads.size, threads.size)})  ${short(t.text, 110)}`,
  );

if (sampleSize > 0) {
  // Evenly spaced through the recalls, so the same sample comes back from one run to the next.
  const step = Math.max(1, Math.floor(withRecall.length / sampleSize));
  console.log(
    `\nSample (every ${step}${step === 1 ? 'st' : 'th'} message with a recall):`,
  );

  for (let i = 0; i < withRecall.length; i += step) {
    const r = withRecall[i]!;
    console.log(
      `\n[${r.project}]${r.app ? ' (app-written)' : ''} ${short(r.message, 200)}`,
    );

    for (const e of r.recalled)
      console.log(
        `    ${e.score.toFixed(2)}  ${short(e.text, 130)}\n          shares ${e.shared.join(', ')} (${Math.round(e.cover * 100)}% of the entry, ${Math.round(e.focus * 100)}% of the message)`,
      );
  }
}

const out = option('out');

if (out) {
  writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n'));
  console.log(`\nWrote ${rows.length} messages to ${out}`);
}
