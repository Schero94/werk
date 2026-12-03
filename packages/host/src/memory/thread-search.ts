import type {ThreadArchiveHit} from '@n8n-loop/core';

import type {Storage} from '../data/storage';
import type {WorkspaceStore} from '../stores/workspace-store';

export interface SearchArchiveQuery {
  query?: string;
  project?: string;
  since?: string;
  until?: string;
  limit?: number;
}

/**
 * Searches past thread transcripts in Postgres/PGlite (`thread_messages.search_tsv`) and joins the hits with thread
 * metadata (title, project name, updatedAt) from `WorkspaceStore`. Excludes the calling thread so results point to
 * other conversations.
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

  // Pre-filter candidate threads by project, date window, and non-current thread.
  const candidates = store.threads.filter(t => {
    if (t.id === currentThreadId) return false;
    if (sinceMs !== undefined && t.updatedAt < sinceMs) return false;
    if (untilMs !== undefined && t.updatedAt > untilMs) return false;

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

  if (!storage.threadLog.search) return [];

  const rawHits = await storage.threadLog.search({
    query,
    threadIds: candidates.map(t => t.id),
    limit: limit * 2,
  });

  // Deduplicate to the top-ranked message hit per thread.
  const seen = new Set<string>();
  const results: ThreadArchiveHit[] = [];

  for (const hit of rawHits) {
    if (seen.has(hit.threadId)) continue;
    const thread = byId.get(hit.threadId);
    if (!thread) continue;
    seen.add(hit.threadId);
    results.push({
      threadId: thread.id,
      title: thread.title,
      project: projectNames.get(thread.projectId),
      updatedAt: formatDate(thread.updatedAt),
      snippet: hit.snippet,
    });

    if (results.length >= limit) break;
  }

  return results;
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
