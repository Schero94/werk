// Blocks a release unless CI (ci.yml) has already completed with success on the exact commit being released.
// When HEAD is an automated version-bump commit (`chore: release vX.Y.Z [skip ci]`) from github-actions[bot]
// that only touches apps/desktop/package.json, walks to its parent commit so follow-up releases (e.g. cloud
// right after desktop) are not blocked.
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const RELEASE_BOT_EMAIL =
  '41898282+github-actions[bot]@users.noreply.github.com';

const VERSION_BUMP_SUBJECT = /^chore: release v\d+\.\d+\.\d+ \[skip ci\]$/;
const MAX_BUMP_HOPS = 5;

export function inspectGitCommit(sha) {
  const meta = execFileSync(
    'git',
    ['show', '-s', '--format=%s%n%ae%n%P', sha],
    {encoding: 'utf8'},
  );

  const [subject = '', authorEmail = '', parentsLine = ''] = meta
    .trimEnd()
    .split('\n');

  const filesRaw = execFileSync(
    'git',
    ['diff-tree', '--no-commit-id', '--name-only', '-r', sha],
    {encoding: 'utf8'},
  ).trim();

  return {
    subject,
    authorEmail,
    parents: parentsLine ? parentsLine.split(' ').filter(Boolean) : [],
    files: filesRaw ? filesRaw.split('\n').filter(Boolean) : [],
  };
}

/**
 * Resolves the commit SHA whose CI run must be green. Walks past automated
 * version-bump commits that only touch `apps/desktop/package.json`.
 */
export function resolveCiTargetSha(sha, inspect = inspectGitCommit) {
  let current = sha;

  for (let hop = 0; hop < MAX_BUMP_HOPS; hop++) {
    const commit = inspect(current);
    const isAutomatedVersionBump =
      VERSION_BUMP_SUBJECT.test(commit.subject) &&
      commit.authorEmail === RELEASE_BOT_EMAIL &&
      commit.parents.length === 1 &&
      commit.files.length === 1 &&
      commit.files[0] === 'apps/desktop/package.json';

    if (!isAutomatedVersionBump) break;
    current = commit.parents[0];
  }

  return current;
}

/**
 * Evaluates GitHub Actions workflow runs for a commit SHA and returns either
 * `{ok: true, run}` or `{ok: false, reason}`.
 */
export function evaluateCiRuns(runs, sha) {
  if (!Array.isArray(runs) || runs.length === 0) {
    return {
      ok: false,
      reason: `No CI workflow run found for ${sha}. Wait for CI on main before releasing.`,
    };
  }

  const matching = runs.filter(
    run =>
      (!run.head_sha || run.head_sha === sha) &&
      (!run.head_branch || run.head_branch === 'main'),
  );

  if (matching.length === 0) {
    return {
      ok: false,
      reason: `No main-branch CI workflow run found for ${sha}. Wait for CI on main before releasing.`,
    };
  }

  const passed = matching.find(
    run => run.status === 'completed' && run.conclusion === 'success',
  );

  if (passed) {
    return {ok: true, run: passed};
  }

  const latest = matching[0];
  const link = latest.html_url ? ` (${latest.html_url})` : '';

  if (latest.status !== 'completed') {
    return {
      ok: false,
      reason: `CI is still ${latest.status} for ${sha}${link}. Wait for it to pass before releasing.`,
    };
  }

  return {
    ok: false,
    reason: `CI did not pass for ${sha} (conclusion: ${latest.conclusion ?? 'unknown'})${link}.`,
  };
}

export function fetchCiRuns(repo, sha) {
  const raw = execFileSync(
    'gh',
    [
      'api',
      `repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=20`,
      '--jq',
      '.workflow_runs',
    ],
    {encoding: 'utf8'},
  );

  return JSON.parse(raw);
}

const isDirectRun =
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectRun) {
  if (process.argv.length > 2) {
    throw new Error('Unexpected release CI gate arguments.');
  }

  const repo = process.env.GITHUB_REPOSITORY;
  const sha = process.env.GITHUB_SHA;

  if (!repo || !sha) {
    console.error(
      '::error::GITHUB_REPOSITORY and GITHUB_SHA are required to verify CI status.',
    );

    process.exit(1);
  }

  const targetSha = resolveCiTargetSha(sha);

  if (targetSha !== sha) {
    console.log(
      `HEAD ${sha} is an automated release version bump; checking CI on parent ${targetSha}.`,
    );
  }

  const runs = fetchCiRuns(repo, targetSha);
  const verdict = evaluateCiRuns(runs, targetSha);

  if (!verdict.ok) {
    console.error(`::error::${verdict.reason}`);
    process.exit(1);
  }

  console.log(
    `Verified green CI run for ${targetSha}: ${verdict.run.html_url ?? verdict.run.id}`,
  );
}
