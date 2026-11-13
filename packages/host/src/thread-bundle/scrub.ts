import {
  HOME_PLACEHOLDER,
  PROJECT_PLACEHOLDER,
  REDACTED_SECRET,
} from '@n8n-loop/protocol/host-api/thread-bundle';

import {findPersonalData} from '../pii-scan';
import {redactSecrets} from '../secret-scan';

/** Where the thread's own files (attachments, canvases) live in the bundle's text, wherever the host keeps them. */
export const THREAD_PLACEHOLDER = '$thread';

/** At most this many personal-data hits are listed; the rest are counted in the last one's place. */
const MAX_PERSONAL = 50;

export interface PersonalHit {
  kind: string;
  where: string;
  /** What was found: the email address, or a card number with all but its last 4 digits hidden. */
  value: string;
  snippet: string;
}

const BASE64 = /^(?:data:[\w/+.-]+;base64,)?[A-Za-z0-9+/=\s]+$/;

/** A folder and what it's written as in the bundle. */
type PathSwap = [from: string, to: string];

/**
 * Cleans text on its way into a bundle: the exporter's folders become placeholders, secrets are replaced, and personal
 * data is noted (not removed) for the user to review. Folders are matched longest first, so a project inside the home
 * folder becomes `$project`, not `~/…`.
 */
export class Scrubber {
  secrets = 0;
  readonly personal: PersonalHit[] = [];
  private personalCount = 0;
  private readonly swaps: PathSwap[];

  constructor(
    folders: {home: string; projects: readonly string[]; thread: string},
    private readonly known: readonly string[],
  ) {
    const swaps: PathSwap[] = [
      [folders.thread, THREAD_PLACEHOLDER],
      ...folders.projects.map((p, i): PathSwap => [p, projectPlaceholder(i)]),
      [folders.home, HOME_PLACEHOLDER],
    ];

    this.swaps = swaps
      .filter(([from]) => from.length > 1)
      .toSorted((a, b) => b[0].length - a[0].length);
  }

  /** One piece of text, with `where` naming it for the review list. */
  text(value: string, where: string): string {
    // Image data and other base64 blobs hold no paths or readable secrets, and are slow to scan.
    if (value.length > 4096 && BASE64.test(value)) return value;
    let out = value;
    for (const [from, to] of this.swaps) out = replacePath(out, from, to);
    const redacted = redactSecrets(out, this.known, REDACTED_SECRET);
    this.secrets += redacted.count;
    this.notePersonal(redacted.text, where);

    return redacted.text;
  }

  /** Every string in a JSON value, cleaned one by one so the result is still valid JSON. Keys are left alone. */
  json<T>(value: T, where: string): T {
    return mapStrings(value, s => this.text(s, where)) as T;
  }

  /** Personal-data hits beyond the listed ones. */
  get morePersonal(): number {
    return this.personalCount - this.personal.length;
  }

  private notePersonal(text: string, where: string): void {
    for (const kind of findPersonalData(text)) {
      this.personalCount++;
      if (this.personal.length >= MAX_PERSONAL) continue;
      this.personal.push({kind, where, ...snippetOf(text, kind)});
    }
  }
}

/** `$project` for a project's first folder, `$project2`, `$project3`… for the rest. */
export function projectPlaceholder(index: number): string {
  return index === 0
    ? PROJECT_PLACEHOLDER
    : `${PROJECT_PLACEHOLDER}${index + 1}`;
}

/**
 * The bundle's placeholders swapped for folders on this computer. `projects` are the project's folders, in order; a
 * placeholder for a folder it doesn't have falls back to its first. Only `~/` is a home folder, since a lone `~` is
 * ordinary text.
 */
export function restorePaths(
  text: string,
  folders: {home: string; projects: readonly string[]; thread: string},
): string {
  const first = folders.projects[0];

  return text
    .replaceAll(THREAD_PLACEHOLDER, folders.thread)
    .replace(/\$project(\d*)/g, (match, n: string) => {
      const index = n ? Number(n) - 1 : 0;

      return folders.projects[index] ?? first ?? match;
    })
    .replace(/(^|[\s"'`(=:[])~(?=\/)/g, `$1${folders.home}`);
}

/** Every string in a JSON value mapped by `fn`. */
export function mapStrings(value: unknown, fn: (s: string) => string): unknown {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map(v => mapStrings(v, fn));
  if (!value || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)]),
  );
}

/** Replaces `from` wherever it's a whole folder: followed by a separator, the end, or something that isn't a name. */
function replacePath(text: string, from: string, to: string): string {
  if (!text.includes(from)) return text;
  const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  return text.replace(new RegExp(`${escaped}(?![\\w.-])`, 'g'), to);
}

const EMAIL =
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/;

const CARD = /\b\d(?:[ -]?\d){12,18}\b/;

/** A few words around the hit, so the user can tell what it is without opening the file. */
function snippetOf(
  text: string,
  kind: string,
): {value: string; snippet: string} {
  const email = kind === 'email address';
  const match = (email ? EMAIL : CARD).exec(text);
  if (!match) return {value: '', snippet: ''};
  const start = Math.max(0, match.index - 30);
  const end = Math.min(text.length, match.index + match[0].length + 30);
  const value = email
    ? match[0]
    : `•••• ${match[0].replace(/\D/g, '').slice(-4)}`;

  return {
    value,
    snippet: `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ')}${end < text.length ? '…' : ''}`,
  };
}
