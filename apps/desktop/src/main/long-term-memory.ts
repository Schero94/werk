import {checkRules, type DurableCandidate, renderMemory} from '@rokura/core';
import {
  type MemoryScope,
  type PermissionRule,
  type MemoryStore,
  memoryScopeKey,
} from '@rokura/protocol';

import type {WorkspaceStore} from './stores/workspace-store';

export interface ProjectMemoryScopes {
  /** Where facts about the project go: its first repository's, keyed on the remote, else the project's own. */
  project: MemoryScope;
  /** The project's other repositories, which its threads read too. */
  alsoRead: MemoryScope[];
}

/** Whether the project's threads use long-term memory; on unless the user turned it off. */
export function memoryOn(store: WorkspaceStore, projectId: string): boolean {
  return !store.projects.find(p => p.id === projectId)?.memoryOff;
}

export function projectMemoryScopes(
  store: WorkspaceStore,
  projectId: string,
): ProjectMemoryScopes {
  const project = store.projects.find(p => p.id === projectId);
  const repos = [
    ...new Set(
      (project?.sources ?? []).flatMap(s =>
        s.repo?.remote ? [s.repo.remote] : [],
      ),
    ),
  ].map((remote): MemoryScope => ({kind: 'repo', remote}));

  const [first, ...rest] = repos;

  return first
    ? {project: first, alsoRead: rest}
    : {project: {kind: 'project', projectId}, alsoRead: []};
}

/** What the Observer is shown, so it doesn't suggest keeping facts memory already has. */
export async function longTermForObserver(
  memory: MemoryStore,
  scopes: ProjectMemoryScopes,
): Promise<string> {
  const all: MemoryScope[] = [
    {kind: 'user'},
    scopes.project,
    ...scopes.alsoRead,
  ];

  return renderMemory(
    await Promise.all(
      all.map(async scope => ({
        title: memoryScopeKey(scope),
        entries: await memory.find({scopes: [scope], limit: 200}),
      })),
    ),
  );
}

/**
 * The Observer's durable facts become proposals, saved at once unless the user asked to approve memory first
 * (then they wait in the Memory view, or a saved rule approves them).
 * Skips facts memory or the pending list already has word for word. Never throws: memory is a side effect.
 */
export async function proposeDurable(
  memory: MemoryStore,
  scopes: ProjectMemoryScopes,
  threadId: string,
  candidates: readonly DurableCandidate[],
  /** Saved permission rules: a memory rule the user chose ("don't ask again") approves the suggestion at once. */
  rules: readonly PermissionRule[] = [],
  askFirst = false,
): Promise<void> {
  if (!candidates.length) return;
  const norm = (s: string) => s.toLowerCase().replace(/\W+/g, ' ').trim();

  try {
    const targets = [{kind: 'user'} as MemoryScope, scopes.project];
    const [entries, pending] = await Promise.all([
      memory.find({scopes: targets, all: true, limit: 500}),
      memory.proposals(targets),
    ]);

    const seen = new Set([
      ...entries.map(e => norm(e.text)),
      ...pending.flatMap(p =>
        p.change.kind === 'add' ? [norm(p.change.fields.text)] : [],
      ),
    ]);

    for (const c of candidates) {
      if (seen.has(norm(c.text))) continue;
      seen.add(norm(c.text));
      const scope: MemoryScope =
        c.scope === 'user' ? {kind: 'user'} : scopes.project;

      const change = {
        kind: 'add' as const,
        fields: {text: c.text, confidence: 'observed' as const},
      };

      const reason = 'Noticed while condensing the thread.';
      const proposal = await memory
        .propose({
          scope,
          change,
          source: `thread:${threadId}`,
          origin: 'agent',
          reason,
        })
        .catch(() => undefined); // e.g. it looked like a secret

      const allowed =
        proposal &&
        (!askFirst ||
          checkRules(rules, {
            kind: 'app',
            proposal: {
              domain: 'memory',
              scope,
              change,
              origin: 'agent',
              reason,
            },
          }) === 'allow');

      // By the user's setting or saved rule.
      if (allowed)
        await memory.approve(proposal.id, 'user').catch(() => undefined);
    }
  } catch (error) {
    console.warn('[memory] could not propose durable facts:', error);
  }
}
