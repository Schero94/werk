import type {MemoryEntry} from '@n8n-loop/protocol';

/**
 * Long-term memory as the model sees it: entries rendered in the Agent Memory Repo's one-line style. The store holds
 * the records; this is only their view in the prompt.
 */

/** About 1k tokens: what memory may take of every request. The rest is a search away. */
export const MEMORY_CONTEXT_CHARS = 4000;

/**
 * How many entries of a topic the context lists; the rest are a topic away, so memory stays a short index as it grows.
 */
export const TOPIC_PREVIEW = 3;

export interface MemorySection {
  /** Heading for the entries, e.g. "Yours" or "github.com/acme/api". */
  title: string;
  entries: readonly MemoryEntry[];
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const fileNote = (e: MemoryEntry) =>
  e.artifact ? ` (file: ${e.artifact.name})` : '';

/** An entry's saved file in full, fenced, for when the entry is read rather than listed. */
export function memoryArtifact(e: MemoryEntry): string {
  if (!e.artifact) return '';
  const fence = e.artifact.body.includes('```') ? '~~~~' : '```';
  const lang = e.artifact.name.split('.').pop() ?? '';

  return `${fence}${lang} ${e.artifact.name}\n${e.artifact.body.replace(/\n$/, '')}\n${fence}`;
}

/**
 * One entry as a line: its summary, its exact details, then where it came from. With `full`, a saved file follows in
 * full; else only its name.
 */
export function memoryLine(e: MemoryEntry, full = false): string {
  const meta = [
    `id: ${e.id}`,
    `source: ${e.source}`,
    `added: ${day(e.createdAt)}`,
    ...(e.confidence === 'inferred' ? ['inferred'] : []),
  ].join('; ');

  const details = e.details?.length
    ? ` {${e.details.map(d => `${d.key}: ${d.value.replace(/\s+/g, ' ')}`).join('; ')}}`
    : '';

  const line = `- ${e.text.replace(/\s+/g, ' ')}${details}${fileNote(e)} [${meta}]`;

  return full && e.artifact ? `${line}\n${memoryArtifact(e)}` : line;
}

/** An entry in the index: its summary and id only; the memory tool's search gives the rest. */
export function memoryIndexLine(e: MemoryEntry): string {
  return `- ${e.text.replace(/\s+/g, ' ')}${fileNote(e)} [id: ${e.id}]`;
}

const isGoal = (e: MemoryEntry, now: number) =>
  e.kind === 'goal' && (!e.expires || e.expires > now);

/**
 * Memory as every session starts with it, shortest first: current goals, then the core entries (pinned, or picked by
 * dreaming) in full, then an index of the rest grouped by topic: the first `TOPIC_PREVIEW` of each topic, one short
 * line each, and how many more the topic holds, opened with the memory tool. Whatever doesn't fit in `maxChars` is
 * left for the memory tool's search, and the text says so. Entries come in the store's order.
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
      .map(e => memoryLine(e))
      .filter(fits);

    const topics = new Map<string, MemoryEntry[]>();

    for (const e of rest)
      if (!e.pinned && !e.core)
        topics.set(e.topic, [...(topics.get(e.topic) ?? []), e]);

    const byTopic: [string, string[]][] = [];

    for (const [topic, entries] of topics) {
      const lines = entries
        .slice(0, TOPIC_PREVIEW)
        .map(memoryIndexLine)
        .filter(fits);

      const more = entries.length - TOPIC_PREVIEW;

      if (more > 0) {
        const note = `- (${more} more: open topic ${topic})`;
        if (fits(note)) lines.push(note);
        else left += more;
      }

      if (lines.length) byTopic.push([topic, lines]);
    }

    if (!core.length && !byTopic.length) continue;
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
  /** The user said it in their own messages, rather than it being inferred from the agent's work. */
  userSaid?: boolean;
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
