import type {ThreadArchiveHit} from '@n8n-loop/core';

import type {Storage} from '../data/storage';
import type {WorkspaceStore} from '../stores/workspace-store';

export interface SearchArchiveQuery {
  query?: string;
  project?: string;
  since?: string;
  until?: string;
  limit?: number;
  /** Optional caller ACL tags (e.g. `['org', 'team:coreex-staff']`). When provided with `threadVisibility`, restricts hits to permitted threads. */
  visibilities?: readonly string[];
  /** Optional resolver returning a thread's ACL tag (default `'org'`). */
  threadVisibility?: (threadId: string) => string | undefined;
}

/**
 * Searches past thread transcripts in Postgres/PGlite (`thread_messages.search_tsv`) plus thread titles, applies
 * recency-boosted ranking so newer reversals outrank older kickoff threads, and joins the hits with thread metadata
 * (title, project name, updatedAt, turn) from `WorkspaceStore`. Excludes the calling thread so results point to other
 * conversations.
 */
export async function searchThreadArchive(
  storage: Storage,
  store: WorkspaceStore,
  currentThreadId: string,
  input: SearchArchiveQuery,
): Promise<ThreadArchiveHit[]> {
  const limit = Math.max(1, Math.min(input.limit ?? 12, 30));
  const sinceMs = parseIsoDate(input.since, 'start');
  const untilMs = parseIsoDate(input.until, 'end');
  const projectNeedle = input.project?.trim().toLowerCase();

  const projectNames = new Map(store.projects.map(p => [p.id, p.name]));
  const allowedVis = input.visibilities ? new Set(input.visibilities) : null;

  // Pre-filter candidate threads by project, date window, ACL visibility, and non-current thread.
  const candidates = store.threads.filter(t => {
    if (t.id === currentThreadId) return false;
    if (sinceMs !== undefined && t.updatedAt < sinceMs) return false;
    if (untilMs !== undefined && t.updatedAt > untilMs) return false;

    if (allowedVis && input.threadVisibility) {
      const vis = input.threadVisibility(t.id) ?? 'org';
      if (!allowedVis.has(vis)) return false;
    }

    if (projectNeedle) {
      const name = (projectNames.get(t.projectId) ?? '').toLowerCase();

      if (
        t.projectId.toLowerCase() !== projectNeedle &&
        !name.includes(projectNeedle)
      ) {
        return false;
      }
    }

    return true;
  });

  if (candidates.length === 0) return [];

  const byId = new Map(candidates.map(t => [t.id, t]));
  const query = input.query?.trim() ?? '';

  // Date/project browse without a text query: return most recent matching threads.
  if (!query) {
    return candidates
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit)
      .map(t => ({
        threadId: t.id,
        title: t.title,
        project: projectNames.get(t.projectId),
        updatedAt: formatDate(t.updatedAt),
        snippet: '',
      }));
  }

  const queryTokens = tokenizeQuery(query);
  const nowMs = Math.max(Date.now(), ...candidates.map(t => t.updatedAt));

  // Combine body FTS hits with title matches in a single scored map.
  const scored = new Map<
    string,
    {score: number; snippet: string; turn?: number; updatedAt: number}
  >();

  if (storage.threadLog.search) {
    const rawHits = await storage.threadLog.search({
      query,
      threadIds: candidates.map(t => t.id),
      limit: Math.min(50, limit * 3),
    });

    for (const hit of rawHits) {
      const thread = byId.get(hit.threadId);
      if (!thread) continue;
      const titleBoost = titleMatchScore(thread.title, queryTokens) * 0.35;
      const recency = recencyFactor(thread.updatedAt, nowMs);
      const total = (hit.rank + titleBoost) * recency;
      const prev = scored.get(thread.id);

      if (!prev || total > prev.score) {
        scored.set(thread.id, {
          score: total,
          snippet: hit.snippet,
          turn: hit.turn,
          updatedAt: thread.updatedAt,
        });
      }
    }
  }

  // Title-only matches (e.g. thread title contains "EU morning peak" even if body doesn't).
  if (queryTokens.length > 0) {
    for (const thread of candidates) {
      const titleScore = titleMatchScore(thread.title, queryTokens);
      // Require strong title coverage (>= 60% of query tokens, or >= 2 matching tokens).
      const matchedCount = countMatchedTokens(thread.title, queryTokens);
      if (titleScore < 0.6 && matchedCount < 2) continue;
      const recency = recencyFactor(thread.updatedAt, nowMs);
      const total = titleScore * 0.45 * recency;
      const prev = scored.get(thread.id);

      if (!prev) {
        scored.set(thread.id, {
          score: total,
          snippet: `(matched title) ${thread.title}`,
          updatedAt: thread.updatedAt,
        });
      } else if (total > prev.score) {
        scored.set(thread.id, {...prev, score: total});
      }
    }
  }

  return [...scored.entries()]
    .sort((a, b) => b[1].score - a[1].score || b[1].updatedAt - a[1].updatedAt)
    .slice(0, limit)
    .map(([threadId, info]) => {
      const thread = byId.get(threadId)!;

      return {
        threadId: thread.id,
        title: thread.title,
        project: projectNames.get(thread.projectId),
        updatedAt: formatDate(thread.updatedAt),
        ...(info.turn !== undefined ? {turn: info.turn} : {}),
        snippet: info.snippet,
      };
    });
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'how',
  'are',
  'was',
  'were',
  'been',
  'have',
  'has',
  'had',
  'not',
  'but',
  'all',
  'any',
  'can',
  'did',
  'does',
  'our',
  'out',
  'into',
  'about',
]);

function tokenizeQuery(query: string): string[] {
  return [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(t => t.length >= 2 && !STOP_WORDS.has(t)),
    ),
  ];
}

function countMatchedTokens(
  title: string,
  queryTokens: readonly string[],
): number {
  const lower = title.toLowerCase();
  let matched = 0;

  for (const tok of queryTokens) {
    if (lower.includes(tok)) matched++;
  }

  return matched;
}

function titleMatchScore(
  title: string,
  queryTokens: readonly string[],
): number {
  if (queryTokens.length === 0) return 0;

  return countMatchedTokens(title, queryTokens) / queryTokens.length;
}

/**
 * Recency multiplier in [0.5, 1.5] with ~25-day half-life so a newer reversal thread outranks an older kickoff
 * thread of similar lexical relevance, while a clearly more relevant older thread still wins.
 */
function recencyFactor(updatedAtMs: number, nowMs: number): number {
  const ageDays = Math.max(0, (nowMs - updatedAtMs) / (24 * 60 * 60 * 1000));

  return 0.5 + 1.0 * Math.exp(-ageDays / 25);
}

function parseIsoDate(
  value: string | undefined,
  edge: 'start' | 'end',
): number | undefined {
  if (!value?.trim()) return undefined;
  const raw = value.trim();
  // Date-only "YYYY-MM-DD": include the whole day when used as `until`.
  const iso =
    /^\d{4}-\d{2}-\d{2}$/.test(raw) && edge === 'end'
      ? `${raw}T23:59:59.999Z`
      : raw;

  const ms = Date.parse(iso);

  return Number.isNaN(ms) ? undefined : ms;
}

function formatDate(ms: number): string {
  try {
    return new Date(ms).toISOString().slice(0, 10);
  } catch {
    return '';
  }
}
