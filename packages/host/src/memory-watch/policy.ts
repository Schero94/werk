import {checkRules} from '@rokura/core';
import type {
  MemoryChange,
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
 *   - it never saves to the user's own memory without the user;
 *   - it never saves without the user unless the classifier labelled it, and a saved rule allows it.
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
}

/** The entry the candidate restates: the classifier's pick when it ran, else the closest by wording. */
export function restates(ctx: GuardContext): MemoryEntry | undefined {
  const active = ctx.entries.filter(e => e.status === 'active');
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

export function plan({ctx, scopes, rules}: PolicyInput): Plan {
  const {candidate, text, label} = ctx;
  const near = restates(ctx);
  const busy = new Set(
    ctx.pending.flatMap(p => ('entryId' in p.change ? [p.change.entryId] : [])),
  );

  let scope: MemoryScope =
    candidate.scope === 'user' ? {kind: 'user'} : scopes.project;

  let change: MemoryChange;

  if (near) {
    if (near.pinned) return {kind: 'drop', why: 'Would change a pinned entry.'};
    if (busy.has(near.id))
      return {kind: 'drop', why: 'That entry already has a change waiting.'};
    scope = near.scope;
    change = {kind: 'update', entryId: near.id, fields: {text}};
  } else
    change = {kind: 'add', fields: {text, confidence: candidate.confidence}};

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

  const autoSave = ruleAllows && scope.kind !== 'user' && label !== undefined;
  const why = autoSave
    ? 'A saved rule allows it.'
    : scope.kind === 'user'
      ? "The user's own memory always needs the user."
      : !label
        ? 'Not labelled by the classifier; needs the user.'
        : near
          ? 'Updates a similar entry; needs the user.'
          : 'Needs the user.';

  return {kind: 'propose', scope, change, autoSave, why};
}
