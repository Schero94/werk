import type {Segment} from './composer-input';

/** Where unsent text is kept between runs of the app. */
const KEY = 'rokura.drafts';

/** How many threads' drafts are kept; the ones typed in longest ago drop out first. */
const MAX_DRAFTS = 100;

/** How long typing has to pause before the drafts are written out. */
const WRITE_DELAY = 300;

/** Text runs and link chips survive a restart; image chips don't, as their images aren't kept. */
const isKept = (s: unknown): s is Segment =>
  typeof s === 'string' ||
  (typeof s === 'object' &&
    s !== null &&
    typeof (s as {url?: unknown}).url === 'string');

function read(): Map<string, Segment[]> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null) return new Map();

    return new Map(
      Object.entries(parsed).flatMap(([k, list]) => {
        const kept = Array.isArray(list) ? list.filter(isKept) : [];

        return kept.length ? [[k, kept] as const] : [];
      }),
    );
  } catch {
    return new Map();
  }
}

const drafts = read();
let timer: ReturnType<typeof setTimeout> | undefined;

function write() {
  clearTimeout(timer);
  timer = undefined;
  const kept = [...drafts]
    .map(([k, list]) => [k, list.filter(isKept)] as const)
    .filter(([, list]) => list.length > 0)
    .slice(-MAX_DRAFTS);

  try {
    if (kept.length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Storage full or unavailable: drafts still last until the app closes.
  }
}

// Typing just before quitting still makes it to disk.
window.addEventListener('beforeunload', () => {
  if (timer !== undefined) write();
});

/** Unsent text per thread (with its link chips), kept across switching threads and restarts. */
export const keptDrafts = {
  get: (key: string): Segment[] | undefined => drafts.get(key),
  set(key: string, segments: Segment[]): void {
    // Newest last, so the oldest drop out first.
    drafts.delete(key);
    if (segments.length) drafts.set(key, segments);
    clearTimeout(timer);
    timer = setTimeout(write, WRITE_DELAY);
  },
};
