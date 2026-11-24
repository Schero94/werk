import {execFile} from 'node:child_process';

import type {BranchPr} from '@n8n-loop/protocol/host-api/types';

/** `gh` asks GitHub, so a slow network mustn't hold the panel. */
const GH_TIMEOUT_MS = 10_000;

/** The panel asks again after every commit and push; GitHub is asked at most this often per branch. */
const CACHE_MS = 60_000;

const cache = new Map<string, {at: number; pr: Promise<BranchPr | null>}>();

/**
 * The pull request opened from `branch` in the repository at `root`, the newest when there were several, as the GitHub
 * CLI finds it. Null when there is none, and whenever it can't be told: no `gh`, not signed in, not a GitHub remote.
 */
export function branchPr(
  root: string,
  branch: string,
): Promise<BranchPr | null> {
  const key = `${root}\0${branch}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.pr;

  const pr = ghPr(root, branch);
  cache.set(key, {at: Date.now(), pr});

  return pr;
}

function ghPr(root: string, branch: string): Promise<BranchPr | null> {
  return new Promise(done =>
    execFile(
      'gh',
      ['pr', 'view', branch, '--json', 'number,title,url,state,isDraft'],
      {cwd: root, timeout: GH_TIMEOUT_MS},
      (error, stdout) => done(error ? null : parsePr(stdout)),
    ),
  );
}

export function parsePr(json: string): BranchPr | null {
  try {
    const raw = JSON.parse(json) as {
      number?: unknown;
      title?: unknown;
      url?: unknown;
      state?: unknown;
      isDraft?: unknown;
    };

    if (
      typeof raw.number !== 'number' ||
      typeof raw.title !== 'string' ||
      typeof raw.url !== 'string' ||
      !raw.url.startsWith('https://')
    )
      return null;

    let state: BranchPr['state'] = raw.isDraft ? 'draft' : 'open';
    if (raw.state === 'MERGED') state = 'merged';
    else if (raw.state === 'CLOSED') state = 'closed';

    return {number: raw.number, title: raw.title, url: raw.url, state};
  } catch {
    return null;
  }
}
