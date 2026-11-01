/**
 * MCP servers often publish dozens of tools named `verb_subject` (`list_issues`, `get_issue`).
 * Grouping on the subject turns that catalog into sections you can scan.
 */

const VERB_ORDER = [
  'list',
  'search',
  'find',
  'query',
  'get',
  'read',
  'fetch',
  'describe',
  'create',
  'add',
  'save',
  'update',
  'edit',
  'set',
  'patch',
  'prepare',
  'upload',
  'download',
  'send',
  'start',
  'stop',
  'delete',
  'remove',
  'archive',
  'unarchive',
  'cancel',
];

const VERBS = new Set<string>(VERB_ORDER);

const READS = new Set([
  'list',
  'search',
  'find',
  'query',
  'get',
  'read',
  'fetch',
  'describe',
  'download',
]);

const REMOVES = new Set(['delete', 'remove', 'archive', 'cancel', 'stop']);

export type ToolKind = 'read' | 'write' | 'remove';

/** What a tool does, guessed from its leading verb; null when the name doesn't start with one. */
export function toolKind(name: string): ToolKind | null {
  const verb = tokens(name)[0] ?? '';
  if (READS.has(verb)) return 'read';
  if (REMOVES.has(verb)) return 'remove';

  return VERBS.has(verb) ? 'write' : null;
}

/** Words that continue an operation instead of naming the subject (`create_attachment_from_upload`). */
const BREAKS = new Set([
  'from',
  'to',
  'for',
  'with',
  'by',
  'of',
  'in',
  'on',
  'via',
  'and',
  'or',
  'as',
  'upload',
  'download',
]);

export interface NamedTool {
  name: string;
  description?: string;
}

export interface ToolGroup {
  id: string;
  label: string;
  tools: NamedTool[];
}

function tokens(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .split(/[^A-Za-z0-9]+/)
    .filter(part => part.length > 0)
    .map(part => part.toLowerCase());
}

function singular(word: string): string {
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (/(ses|xes|zes|ches|shes)$/.test(word) && word.length > 4)
    return word.slice(0, -2);
  // `status` and `focus` are already singular; a trailing s there is part of the word.
  if (/(us|is|ous)$/.test(word)) return word;
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3)
    return word.slice(0, -1);

  return word;
}

/** `list_issue_statuses` and `get_issue_status` share `issue_status`; leftovers are `other`. */
export function toolSubject(name: string): string {
  const parts = tokens(name);
  const first = parts[0];
  const rest =
    parts.length > 1 && first && VERBS.has(first) ? parts.slice(1) : parts;

  const kept: string[] = [];

  for (const part of rest) {
    if (kept.length === 2) break;
    if (kept.length > 0 && BREAKS.has(part)) break;
    kept.push(singular(part));
  }

  return kept.join('_') || 'other';
}

function labelFor(id: string): string {
  if (id === 'other') return 'Other';

  return id
    .split('_')
    .map((word, index) =>
      index === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word,
    )
    .join(' ');
}

function byVerbThenName(a: NamedTool, b: NamedTool): number {
  const rank = (tool: NamedTool) => {
    const verb = tokens(tool.name)[0] ?? '';
    const index = VERB_ORDER.indexOf(verb);

    return index === -1 ? VERB_ORDER.length : index;
  };

  return rank(a) - rank(b) || a.name.localeCompare(b.name);
}

function byName(a: NamedTool, b: NamedTool): number {
  return a.name.localeCompare(b.name);
}

/**
 * Sections of two or more tools that share a subject, largest first.
 * A single leftover bucket, or a catalog that never splits, comes back as one alphabetical list.
 */
export function groupTools(tools: readonly NamedTool[]): ToolGroup[] {
  const buckets = new Map<string, NamedTool[]>();

  for (const tool of tools) {
    const id = toolSubject(tool.name);
    const list = buckets.get(id);
    if (list) list.push(tool);
    else buckets.set(id, [tool]);
  }

  const grouped: ToolGroup[] = [];
  const other: NamedTool[] = [];

  for (const [id, list] of buckets) {
    if (id === 'other' || list.length < 2) other.push(...list);
    else
      grouped.push({
        id,
        label: labelFor(id),
        tools: [...list].sort(byVerbThenName),
      });
  }

  grouped.sort(
    (a, b) => b.tools.length - a.tools.length || a.label.localeCompare(b.label),
  );

  const sections = [...grouped];
  if (other.length > 0)
    sections.push({
      id: 'other',
      label: 'Other',
      tools: [...other].sort(byVerbThenName),
    });
  if (sections.length < 2)
    return [{id: 'all', label: 'All', tools: [...tools].sort(byName)}];

  return sections;
}

/** Keeps the given order when `query` is blank. Name matches come before description-only matches. */
export function filterTools(
  tools: readonly NamedTool[],
  query: string,
): NamedTool[] {
  const words = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(word => word.length > 0);

  if (words.length === 0) return [...tools];

  const ranked: {tool: NamedTool; rank: number}[] = [];

  for (const tool of tools) {
    const name = tool.name.toLowerCase().replaceAll('_', ' ');
    const description = (tool.description ?? '').toLowerCase();
    if (!words.every(word => `${name} ${description}`.includes(word))) continue;
    ranked.push({tool, rank: words.every(word => name.includes(word)) ? 0 : 1});
  }

  ranked.sort(
    (a, b) => a.rank - b.rank || a.tool.name.localeCompare(b.tool.name),
  );

  return ranked.map(entry => entry.tool);
}
