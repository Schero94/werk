// Blocks a release unless CI (ci.yml) has already completed with success on the exact commit being released.
import {execFileSync} from 'node:child_process';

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

  const passed = runs.find(
    run => run.status === 'completed' && run.conclusion === 'success',
  );

  if (passed) {
    return {ok: true, run: passed};
  }

  const latest = runs[0];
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
  import.meta.url === new URL(`file://${process.argv[1]}`).href;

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

  const runs = fetchCiRuns(repo, sha);
  const verdict = evaluateCiRuns(runs, sha);

  if (!verdict.ok) {
    console.error(`::error::${verdict.reason}`);
    process.exit(1);
  }

  console.log(
    `Verified green CI run for ${sha}: ${verdict.run.html_url ?? verdict.run.id}`,
  );
}
