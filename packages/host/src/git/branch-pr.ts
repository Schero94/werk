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

/**
 * The newest pull request opened from `branch` in a `owner/repo` on GitHub, looked up via the REST API with the
 * account's GitHub token (used for cloud threads where `gh` isn't signed in on the host).
 */
export function branchPrFromGitHub(
  slug: string,
  branch: string,
  token: string,
): Promise<BranchPr | null> {
  const key = `gh:${slug}\0${branch}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.pr;

  const pr = fetchGitHubPr(slug, branch, token).then(result => {
    if (result.failed) cache.delete(key);

    return result.pr;
  });

  cache.set(key, {at: Date.now(), pr});

  return pr;
}

async function fetchGitHubPr(
  slug: string,
  branch: string,
  token: string,
): Promise<{pr: BranchPr | null; failed: boolean}> {
  const [owner, repo] = slug.split('/');
  if (!owner || !repo) return {pr: null, failed: false};
  const url =
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls` +
    `?state=all&head=${encodeURIComponent(`${owner}:${branch}`)}&per_page=1&sort=updated&direction=desc`;

  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'n8n-loop',
      },
      signal: AbortSignal.timeout(GH_TIMEOUT_MS),
    });

    if (!res.ok) return {pr: null, failed: true};
    const list = (await res.json()) as {
      number?: unknown;
      title?: unknown;
      html_url?: unknown;
      state?: unknown;
      draft?: unknown;
      merged_at?: unknown;
    }[];

    const first = Array.isArray(list) ? list[0] : undefined;
    if (
      !first ||
      typeof first.number !== 'number' ||
      typeof first.title !== 'string' ||
      typeof first.html_url !== 'string' ||
      !first.html_url.startsWith('https://')
    )
      return {pr: null, failed: false};

    let state: BranchPr['state'] = first.draft ? 'draft' : 'open';
    if (first.merged_at) state = 'merged';
    else if (first.state === 'closed') state = 'closed';

    return {
      pr: {
        number: first.number,
        title: first.title,
        url: first.html_url,
        state,
      },
      failed: false,
    };
  } catch {
    return {pr: null, failed: true};
  }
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
