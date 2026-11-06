import {checkRules} from '@rokura/core';
import type {
  MemoryChange,
  MemoryDetail,
  MemoryEntry,
  MemoryScope,
  PermissionRule,
} from '@rokura/protocol';

import type {ProjectMemoryScopes} from '../long-term-memory';
import {WATCH_LIMITS} from './limits';
import {overlap} from './text';
import type {GuardContext} from './types';

/**
 * What a candidate that passed every guard becomes. The invariants, which no rule or source can lift:
 *   - it only ever adds an entry or updates one; it never removes anything;
 *   - it never touches a pinned entry, or one that already has a change waiting;
 *   - it never saves to the user's own memory without the user, except when the agent writes it in a thread the user
 *     watches and the user chose to let the agent save without asking;
 *   - it never saves without the user unless the classifier labelled it, and a saved rule or that choice allows it.
 */

export type Plan =
  | {kind: 'drop'; why: string}
  | {
      kind: 'propose';
      scope: MemoryScope;
      change: MemoryChange;
      autoSave: boolean;
      why: string;
    };

export interface PolicyInput {
  ctx: GuardContext;
  scopes: ProjectMemoryScopes;
  rules: readonly PermissionRule[];
  /** The user lets the agent's own memory writes save without asking. */
  agentSavesFreely?: boolean;
}

/**
 * The entry the candidate changes: the one the source named, else the classifier's pick when it ran, else the
 * closest by wording.
 */
export function restates(ctx: GuardContext): MemoryEntry | undefined {
  const active = ctx.entries.filter(e => e.status === 'active');
  if (ctx.candidate.entryId)
    return active.find(e => e.id === ctx.candidate.entryId);
  if (ctx.label) return active.find(e => e.id === ctx.label!.sameAs);

  let best: MemoryEntry | undefined;
  let score: number = WATCH_LIMITS.similar;

  for (const e of active) {
    const s = overlap(e.text, ctx.text);

    if (s >= score) {
      best = e;
      score = s;
    }
  }

  return best;
}

/** An entry's details with the candidate's on top, by key, so restating a fact never loses what was known. */
function mergeDetails(
  had: readonly MemoryDetail[] | undefined,
  add: readonly MemoryDetail[],
): MemoryDetail[] {
  const byKey = new Map((had ?? []).map(d => [d.key, d]));
  for (const d of add) byKey.set(d.key, d);

  return [...byKey.values()];
}

export function plan({
  ctx,
  scopes,
  rules,
  agentSavesFreely,
}: PolicyInput): Plan {
  const {candidate, text, label} = ctx;
  if (candidate.entryId && !restates(ctx))
    return {kind: 'drop', why: 'The entry to change is gone.'};

  const near = restates(ctx);
  const busy = new Set(
    ctx.pending.flatMap(p => ('entryId' in p.change ? [p.change.entryId] : [])),
  );

  // The classifier's view of who it's about wins over the source's guess.
  const about =
    label?.about === 'user' || label?.about === 'project'
      ? label.about
      : candidate.scope;

  let scope: MemoryScope = about === 'user' ? {kind: 'user'} : scopes.project;
  const moved = about !== candidate.scope;

  const extra = {
    ...(candidate.topic && {topic: candidate.topic}),
  };

  let change: MemoryChange;

  if (near) {
    if (near.pinned) return {kind: 'drop', why: 'Would change a pinned entry.'};
    if (busy.has(near.id))
      return {kind: 'drop', why: 'That entry already has a change waiting.'};
    scope = near.scope;
    change = {
      kind: 'update',
      entryId: near.id,
      fields: {
        text,
        ...extra,
        ...(candidate.details?.length && {
          details: mergeDetails(near.details, candidate.details),
        }),
      },
    };
  } else
    change = {
      kind: 'add',
      fields: {
        text,
        confidence: candidate.confidence,
        ...extra,
        ...(candidate.details?.length && {details: [...candidate.details]}),
      },
    };

  const ruleAllows =
    checkRules(rules, {
      kind: 'app',
      proposal: {
        domain: 'memory',
        scope,
        change,
        origin: 'agent',
        reason: candidate.reason,
      },
    }) === 'allow';

  const byAgent = candidate.source === 'agent' && agentSavesFreely === true;
  // Moving a fact to another memory than the source chose is a judgement the user should see.
  const autoSave =
    label !== undefined &&
    !moved &&
    (byAgent || (ruleAllows && scope.kind !== 'user'));

  const why = autoSave
    ? byAgent
      ? 'The user lets the agent save memory without asking.'
      : 'A saved rule allows it.'
    : !label
      ? 'Not labelled by the classifier; needs the user.'
      : moved
        ? `Belongs in ${about === 'user' ? "the user's own" : "the project's"} memory; needs the user.`
        : scope.kind === 'user'
          ? "The user's own memory always needs the user."
          : near
            ? 'Updates a similar entry; needs the user.'
            : 'Needs the user.';

  return {kind: 'propose', scope, change, autoSave, why};
}
