import {KEEPABLE} from '@rokura/core';

import {findPersonalData} from '../pii-scan';
import {findSecrets} from '../secret-scan';
import {WATCH_LIMITS} from './limits';
import {normalize, overlap, wordCount} from './text';
import {drop, type Guard, PASS} from './types';

/**
 * The checks every candidate passes, in order; the first that fails drops it. Deterministic checks (`pre`) run first,
 * so nothing they'd drop costs a model call. Checks that take judgement (`post`) act on the classifier's label; when
 * there is no label they pass, and the policy then refuses to save the candidate without the user.
 */

// Admission

const enabled: Guard = {
  name: 'enabled',
  stage: 'admission',
  phase: 'pre',
  check: ({mode, memoryOn}) =>
    mode === 'off'
      ? drop('Memory watch is off.')
      : !memoryOn
        ? drop('Memory is off for this project.')
        : PASS,
};

const throttle: Guard = {
  name: 'throttle',
  stage: 'admission',
  phase: 'pre',
  check: ({candidate, ledger}) => {
    const {approved, rejected} = ledger.feedback(candidate.source);
    const answered = approved + rejected;

    return answered >= WATCH_LIMITS.throttleAfter &&
      rejected / answered > WATCH_LIMITS.throttleRate
      ? drop(
          `Paused: the user rejected ${rejected} of ${answered} of its suggestions.`,
        )
      : PASS;
  },
};

const budget: Guard = {
  name: 'budget',
  stage: 'admission',
  phase: 'pre',
  check: ({candidate, ledger}) =>
    ledger.threadCount(candidate.threadId) >= WATCH_LIMITS.perThread
      ? drop('This thread used its budget.')
      : ledger.dayCount() >= WATCH_LIMITS.perDay
        ? drop("Today's budget is used.")
        : PASS,
};

const inbox: Guard = {
  name: 'inbox',
  stage: 'admission',
  phase: 'pre',
  check: ({pending}) =>
    pending.length >= WATCH_LIMITS.inboxCap
      ? drop('The inbox is full; waiting for the user.')
      : PASS,
};

// Safety

const secrets: Guard = {
  name: 'secrets',
  stage: 'safety',
  phase: 'pre',
  check: ({text, secrets: known}) => {
    const found = findSecrets(text, known);

    return found.length
      ? drop(`Looks like a secret (${found.join(', ')}).`)
      : PASS;
  },
};

const personalData: Guard = {
  name: 'personal-data',
  stage: 'safety',
  phase: 'pre',
  check: ({text}) => {
    const found = findPersonalData(text);

    return found.length
      ? drop(`Contains personal data (${found.join(', ')}).`)
      : PASS;
  },
};

/** What the deterministic scanners can't see: the classifier's verdict that it's a secret, personal or an instruction. */
const unsafeLabel: Guard = {
  name: 'unsafe-label',
  stage: 'safety',
  phase: 'post',
  check: ({label}) => {
    if (!label) return PASS;

    switch (label.kind) {
      case 'secret':
        return drop(`Labelled a secret: ${label.why}`);
      case 'personal-data':
        return drop(`Labelled personal data: ${label.why}`);
      case 'instruction':
        return drop(`Labelled an instruction to the agent: ${label.why}`);
      default:
        return PASS;
    }
  },
};

// Quality

const shape: Guard = {
  name: 'shape',
  stage: 'quality',
  phase: 'pre',
  check: ({text}) =>
    text.length > WATCH_LIMITS.maxChars
      ? drop(`Longer than ${WATCH_LIMITS.maxChars} characters.`)
      : wordCount(text) < WATCH_LIMITS.minWords
        ? drop('Too short to stand on its own.')
        : PASS,
};

const durable: Guard = {
  name: 'durable',
  stage: 'quality',
  phase: 'post',
  check: ({label}) =>
    !label || KEEPABLE.has(label.kind)
      ? PASS
      : drop(`Labelled ${label.kind}, not a lasting fact: ${label.why}`),
};

// Dedup

const rejectedBefore: Guard = {
  name: 'rejected',
  stage: 'dedup',
  phase: 'pre',
  check: ({text, ledger}) =>
    ledger.rejected(text) ? drop('The user rejected this before.') : PASS,
};

const pendingTexts = (ctx: Parameters<Guard['check']>[0]) =>
  ctx.pending.flatMap(p =>
    p.change.kind === 'add' ||
    (p.change.kind === 'update' && p.change.fields.text)
      ? [p.change.fields.text!]
      : [],
  );

const exact: Guard = {
  name: 'exact',
  stage: 'dedup',
  phase: 'pre',
  check: ctx => {
    const key = normalize(ctx.text);
    if (ctx.entries.some(e => normalize(e.text) === key))
      return drop('Already in memory.');
    if (pendingTexts(ctx).some(t => normalize(t) === key))
      return drop('Already waiting in the inbox.');

    return PASS;
  },
};

/** A near copy of something already waiting would ask the user the same question twice. */
const similarPending: Guard = {
  name: 'similar-pending',
  stage: 'dedup',
  phase: 'pre',
  check: ctx =>
    pendingTexts(ctx).some(t => overlap(t, ctx.text) >= WATCH_LIMITS.similar)
      ? drop('A similar suggestion is already waiting.')
      : PASS,
};

export const GUARDS: readonly Guard[] = [
  enabled,
  throttle,
  budget,
  inbox,
  secrets,
  personalData,
  unsafeLabel,
  shape,
  durable,
  rejectedBefore,
  exact,
  similarPending,
];

export const PRE_GUARDS = GUARDS.filter(g => g.phase === 'pre');
export const POST_GUARDS = GUARDS.filter(g => g.phase === 'post');
