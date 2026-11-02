import type {MemoryEntry} from '@rokura/protocol';

/**
 * Long-term memory as the model sees it: entries rendered in the Agent Memory Repo's one-line style. The store holds
 * the records; this is only their view in the prompt.
 */

/** About 2k tokens: what memory may take of every request. */
export const MEMORY_CONTEXT_CHARS = 8000;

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

/**
 * The entries of each section, grouped by topic, until `maxChars` is used; what doesn't fit is left for the memory
 * tool's search, and the text says so. Entries come in the store's order, pinned and newest first.
 */
export function renderMemory(
  sections: readonly MemorySection[],
  maxChars = MEMORY_CONTEXT_CHARS,
): string {
  let used = 0;
  let left = 0;
  const out: string[] = [];

  for (const s of sections) {
    if (!s.entries.length) continue;
    const byTopic = new Map<string, string[]>();

    for (const e of s.entries) {
      const line = memoryLine(e);

      if (used + line.length > maxChars) {
        left++;
        continue;
      }

      used += line.length + 1;
      byTopic.set(e.topic, [...(byTopic.get(e.topic) ?? []), line]);
    }

    if (!byTopic.size) continue;
    out.push(`## ${s.title}`);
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
