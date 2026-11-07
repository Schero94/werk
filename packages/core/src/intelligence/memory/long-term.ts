import type {MemoryEntry} from '@rokura/protocol';

/**
 * Long-term memory as the model sees it: entries rendered in the Agent Memory Repo's one-line style. The store holds
 * the records; this is only their view in the prompt.
 */

/** About 1k tokens: what memory may take of every request. The rest is a search away. */
export const MEMORY_CONTEXT_CHARS = 4000;

export interface MemorySection {
  /** Heading for the entries, e.g. "Yours" or "github.com/acme/api". */
  title: string;
  entries: readonly MemoryEntry[];
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** One entry as a line: its summary, its exact details, then where it came from. */
export function memoryLine(e: MemoryEntry): string {
  const meta = [
    `id: ${e.id}`,
    `source: ${e.source}`,
    `added: ${day(e.createdAt)}`,
    ...(e.confidence === 'inferred' ? ['inferred'] : []),
  ].join('; ');

  const details = e.details?.length
    ? ` {${e.details.map(d => `${d.key}: ${d.value.replace(/\s+/g, ' ')}`).join('; ')}}`
    : '';

  return `- ${e.text.replace(/\s+/g, ' ')}${details} [${meta}]`;
}

/** An entry in the index: its summary and id only; the memory tool's search gives the rest. */
export function memoryIndexLine(e: MemoryEntry): string {
  return `- ${e.text.replace(/\s+/g, ' ')} [id: ${e.id}]`;
}

const isGoal = (e: MemoryEntry, now: number) =>
  e.kind === 'goal' && (!e.expires || e.expires > now);

/**
 * Memory as every session starts with it, shortest first: current goals, then the core entries (pinned, or picked by
 * dreaming) in full, then an index of the rest, one short line each, grouped by topic. Whatever doesn't fit in
 * `maxChars` is left for the memory tool's search, and the text says so. Entries come in the store's order.
 */
export function renderMemory(
  sections: readonly MemorySection[],
  maxChars = MEMORY_CONTEXT_CHARS,
  now = Date.now(),
): string {
  let used = 0;
  let left = 0;
  const out: string[] = [];

  const fits = (line: string) => {
    if (used + line.length > maxChars) {
      left++;

      return false;
    }

    used += line.length + 1;

    return true;
  };

  const goals = sections.flatMap(s => s.entries.filter(e => isGoal(e, now)));
  const goalLines = goals.map(memoryIndexLine).filter(fits);
  if (goalLines.length) out.push('## Current goals', ...goalLines);

  for (const s of sections) {
    const rest = s.entries.filter(e => e.kind !== 'goal');
    if (!rest.length) continue;
    const core = rest
      .filter(e => e.pinned || e.core)
      .map(memoryLine)
      .filter(fits);

    const byTopic = new Map<string, string[]>();

    for (const e of rest) {
      if (e.pinned || e.core) continue;
      const line = memoryIndexLine(e);
      if (fits(line))
        byTopic.set(e.topic, [...(byTopic.get(e.topic) ?? []), line]);
    }

    if (!core.length && !byTopic.size) continue;
    out.push(`## ${s.title}`, ...core);
    for (const [topic, lines] of byTopic) out.push(`### ${topic}`, ...lines);
  }

  if (left)
    out.push(
      `(${left} more ${left === 1 ? 'entry' : 'entries'}: search them with the memory tool.)`,
    );

  return out.join('\n');
}

/** A fact the Observer thinks is worth keeping beyond its thread. */
export interface DurableCandidate {
  /** `user` for the user's own preferences and habits, anywhere; `project` for facts about this codebase. */
  scope: 'user' | 'project';
  text: string;
}

/** The Observer's `<durable>` lines: `- [user] text` or `- [project] text`. Lines without a tag are project facts. */
export function parseDurable(section: string | undefined): DurableCandidate[] {
  if (!section) return [];

  return section.split('\n').flatMap(raw => {
    const line = raw.replace(/^\s*[-*]\s*/, '').trim();
    if (!line || /^\(?none\)?\.?$/i.test(line)) return [];
    const tagged = /^\[(user|project)\]\s*(.+)$/i.exec(line);
    const text = (tagged ? tagged[2]! : line).trim().slice(0, 500);
    if (!text) return [];

    return [
      {
        scope: (tagged?.[1]?.toLowerCase() ?? 'project') as 'user' | 'project',
        text,
      },
    ];
  });
}
