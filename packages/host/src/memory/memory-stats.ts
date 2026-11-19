import type {
  MemoryProposal,
  MemoryRevision,
  MemoryScope,
  MemoryStore,
} from '@n8n-loop/protocol';
import {memoryScopeKey} from '@n8n-loop/protocol';

/**
 * How memory is doing, from its own history: what got saved, what dreaming checked or corrected, and what the user
 * undid. Undos and corrections are the signal that saving went wrong; a quiet inbox and few undos mean it works.
 */
export interface MemoryStats {
  since: number;
  /** Entries added, by who: the user, a thread (the agent or the watch) or dreaming. */
  saved: {user: number; thread: number; dream: number};
  /** Entries dreaming checked against their source thread and found to hold. */
  confirmed: number;
  /** Entries dreaming corrected or marked stale after checking them. */
  corrected: number;
  /** Changes the user undid or reverted: each one is a save that shouldn't have happened. */
  undone: number;
  /** Entries the user removed or edited themselves. */
  userEdits: number;
  proposals: {
    pending: number;
    approved: number;
    rejected: number;
    expired: number;
  };
  /** Active entries, and how many of them have been checked against their source. */
  entries: {active: number; checked: number; goals: number; core: number};
}

const who = (actor: MemoryRevision['actor']) =>
  actor === 'user' ? 'user' : actor.startsWith('dream:') ? 'dream' : 'thread';

export function memoryStats(
  revisions: readonly MemoryRevision[],
  proposals: readonly MemoryProposal[],
  entries: readonly {
    status: string;
    checkedAt?: number;
    kind?: string;
    core?: boolean;
  }[],
  since = 0,
): MemoryStats {
  const stats: MemoryStats = {
    since,
    saved: {user: 0, thread: 0, dream: 0},
    confirmed: 0,
    corrected: 0,
    undone: 0,
    userEdits: 0,
    proposals: {pending: 0, approved: 0, rejected: 0, expired: 0},
    entries: {active: 0, checked: 0, goals: 0, core: 0},
  };

  for (const r of revisions) {
    if (r.at < since) continue;
    const reason = r.reason ?? '';

    if (/^(Reverted|Undone)/.test(reason)) stats.undone++;
    else if (!r.before && r.after) stats.saved[who(r.actor)]++;
    else if (who(r.actor) === 'dream' && reason.startsWith('Checked against'))
      stats.confirmed++;
    else if (
      who(r.actor) === 'dream' &&
      /^Its thread (shows|doesn't)/.test(reason)
    )
      stats.corrected++;
    else if (r.actor === 'user') stats.userEdits++;
  }

  for (const p of proposals)
    if (p.status === 'pending' || p.createdAt >= since)
      stats.proposals[p.status]++;

  for (const e of entries) {
    if (e.status !== 'active') continue;
    stats.entries.active++;
    if (e.checkedAt) stats.entries.checked++;
    if (e.kind === 'goal') stats.entries.goals++;
    if (e.core) stats.entries.core++;
  }

  return stats;
}

/** The stats for some scopes, read from a store. Pending proposals only; the store doesn't list decided ones. */
export async function readMemoryStats(
  store: MemoryStore,
  scopes: MemoryScope[],
  since = 0,
): Promise<MemoryStats> {
  const keys = new Set(scopes.map(memoryScopeKey));
  const [revisions, proposals, entries] = await Promise.all([
    store.changes({since, scopes, limit: 500}),
    store.proposals(scopes),
    scopes.length
      ? store.find({scopes: scopes.slice(0, 10), all: true, limit: 500})
      : Promise.resolve([]),
  ]);

  return memoryStats(
    revisions,
    proposals,
    entries.filter(e => keys.has(memoryScopeKey(e.scope))),
    since,
  );
}
