import {readFileSync, statSync, writeFileSync} from 'node:fs';
import {basename, join, resolve, sep} from 'node:path';

import type {ResolveConflictInput} from '@rokura/protocol/host-api/inputs';
import type {
  ConflictCheckout,
  ConflictState,
} from '@rokura/protocol/host-api/types';

import {
  abortIntegration,
  conflictedFiles,
  continueIntegration,
  git,
  integrationInProgress,
  repoRoot,
  resolveToSide,
} from './git';

/**
 * Resolving conflicts by hand: what conflicts in a place's checkouts, saving a file's resolution, and finishing or
 * aborting the merge or rebase. Checkouts are given as folders; only a file git lists as conflicted is ever written.
 */

/** Larger files are left to an editor; the page would choke on them. */
const MAX_TEXT = 2 * 1024 * 1024;

function readText(path: string): string | null {
  try {
    if (statSync(path).size > MAX_TEXT) return null;
    const buf = readFileSync(path);
    // A NUL byte early on means binary, as git judges it.
    if (buf.subarray(0, 8000).includes(0)) return null;

    return buf.toString('utf8');
  } catch {
    return null;
  }
}

async function checkoutState(path: string): Promise<ConflictCheckout | null> {
  const operation = await integrationInProgress(path);
  const files = await conflictedFiles(path, operation);
  if (!operation && files.length === 0) return null;
  const root = (await repoRoot(path)) ?? path;

  return {
    path,
    name: basename(root),
    operation,
    files: files.map(f => ({...f, text: readText(join(path, f.path))})),
  };
}

export async function conflictState(
  checkouts: string[],
): Promise<ConflictState> {
  const found = await Promise.all(checkouts.map(checkoutState));

  return {checkouts: found.filter((c): c is ConflictCheckout => c !== null)};
}

/** Saves one file's resolution and stages it. The file must be one git lists as conflicted in one of `checkouts`. */
export async function resolveConflict(
  checkouts: string[],
  input: ResolveConflictInput,
): Promise<void> {
  if (!checkouts.includes(input.checkout))
    throw new Error("That folder isn't part of this checkout.");
  const operation = await integrationInProgress(input.checkout);
  const file = (await conflictedFiles(input.checkout, operation)).find(
    f => f.path === input.path,
  );

  if (!file) throw new Error(`${input.path} no longer has conflicts.`);
  const full = resolve(input.checkout, file.path);
  if (!full.startsWith(`${resolve(input.checkout)}${sep}`))
    throw new Error('That file is outside the checkout.');

  if (input.resolution.kind === 'text') {
    writeFileSync(full, input.resolution.text);
    await git(input.checkout, ['add', '--', file.path]);

    return;
  }

  await resolveToSide(
    input.checkout,
    file.path,
    input.resolution.kind,
    operation,
  );
}

/** Finishes the merge or rebase in each checkout that has nothing left to resolve. */
export async function finishConflicts(checkouts: string[]): Promise<void> {
  const state = await conflictState(checkouts);
  const waiting = state.checkouts.filter(c => c.files.length > 0);

  if (waiting.length) {
    const left = waiting.reduce((n, c) => n + c.files.length, 0);
    throw new Error(
      `${left} ${left === 1 ? 'file still has' : 'files still have'} conflicts to resolve first.`,
    );
  }

  for (const c of state.checkouts)
    if (c.operation) await continueIntegration(c.path, c.operation);
}

/** Aborts the merge or rebase in each checkout, which puts it back as it was before. */
export async function abortConflicts(checkouts: string[]): Promise<void> {
  for (const path of checkouts) {
    const operation = await integrationInProgress(path);
    if (operation) await abortIntegration(path, operation);
  }
}
