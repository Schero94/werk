import {viewState} from '@/lib/view-state';

import type {Segment} from './segments';

/** Where unsent text is kept between runs of the app, in the host's view state. */
const KEY = 'drafts';

/** How many threads' drafts are kept; the ones typed in longest ago drop out first. */
const MAX_DRAFTS = 100;

/** How long typing has to pause before the drafts are written out. */
const WRITE_DELAY = 300;

/** Text runs, link chips and mentions survive a restart; image chips don't, as their images aren't kept. */
const isKept = (s: unknown): s is Segment =>
  typeof s === 'string' ||
  (typeof s === 'object' &&
    s !== null &&
    (typeof (s as {url?: unknown}).url === 'string' ||
      typeof (s as {mention?: {target?: unknown}}).mention?.target ===
        'string'));

function read(): Map<string, Segment[]> {
  const parsed = viewState.get(KEY);
  if (typeof parsed !== 'object' || parsed === null) return new Map();

  return new Map(
    Object.entries(parsed).flatMap(([k, list]) => {
      const kept = Array.isArray(list) ? list.filter(isKept) : [];

      return kept.length ? [[k, kept] as const] : [];
    }),
  );
}

/** Read once view state has loaded, which is before anything renders. */
let loaded: Map<string, Segment[]> | undefined;
const drafts = () => (loaded ??= read());

function keep() {
  const kept = [...drafts()]
    .map(([k, list]) => [k, list.filter(isKept)] as const)
    .filter(([, list]) => list.length > 0)
    .slice(-MAX_DRAFTS);

  viewState.set(
    KEY,
    kept.length ? Object.fromEntries(kept) : undefined,
    WRITE_DELAY,
  );
}

// Another window or device typed: its drafts show up on threads opened after.
viewState.subscribe(KEY, () => {
  loaded = undefined;
});

/** Unsent text per thread (with its link chips), kept across switching threads and restarts. */
export const keptDrafts = {
  get: (key: string): Segment[] | undefined => drafts().get(key),
  set(key: string, segments: Segment[]): void {
    // Newest last, so the oldest drop out first.
    drafts().delete(key);
    if (segments.length) drafts().set(key, segments);
    keep();
  },
};
