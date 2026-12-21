// Select a desktop build without committing a version bump to main. The
// explicit prepared path still supports curated notes and combined releases.
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';

import {
  checkNotes,
  cliUpgrade,
  git,
  manifest,
  packageAt,
  releaseAt,
} from './prepare-release.mjs';
import {legacyRepository, repository} from './release-github.mjs';
import {
  assertAvailable,
  compareVersions,
  proposedVersion,
  versionOf,
} from './release-version.mjs';

// Keep bundled Markdown (skills, prompts) eligible. Ignore the website,
// server, root docs, CI, and files that only exercise the shipped code.
const desktopPaths = [
  'apps/desktop/',
  'apps/cli/',
  'packages/',
  'patches/',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'THIRD_PARTY_NOTICES.txt',
  ':(exclude,glob)**/test/**',
  ':(exclude,glob)**/tests/**',
  ':(exclude,glob)**/*.test.*',
  ':(exclude,glob)**/README.md',
  ':(exclude)apps/desktop/CHANGELOG.md',
  ':(exclude)apps/desktop/release.json',
];

function hasChanges(cwd, from, to) {
  return Boolean(
    git(cwd, 'diff', '--name-only', from, to, '--', ...desktopPaths),
  );
}

// The scheduler can fire while another main push is being tested. Follow
// main's first parents, ignoring successful runs from unrelated histories.
async function latestGreen(api, cwd, from, head) {
  const commits = git(cwd, 'rev-list', '--first-parent', `${from}..${head}`)
    .trim()
    .split('\n');

  const filter =
    '/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=100';

  for (let page = 1; page <= 10; page++) {
    const {workflow_runs: runs} = await api.get(`${filter}&page=${page}`);
    const green = new Set(runs.map(run => run.head_sha));
    const source = commits.find(sha => green.has(sha));
    if (source) return source;
    // GitHub returns pushes newest first. No need to scan past the last release.
    if (runs.length < 100 || runs.some(run => run.head_sha === from)) break;
  }

  throw new Error('No successful main CI push since the previous release.');
}

function automaticNotes(cwd, source, previous, version) {
  if (previous.repository === legacyRepository)
    return [
      `n8n Werk ${version} for Apple Silicon Macs and x86_64 Linux.`,
      'Future desktop updates and release notes come from [Werk](https://github.com/n8n-io/werk/releases).',
      cliUpgrade(version),
    ].join('\n\n');

  const base = `refs/tags/${previous.tag}`;
  const log = git(
    cwd,
    'log',
    '--first-parent',
    '--format=%H %s',
    '-n',
    '50',
    `${base}..${source}`,
    '--',
    ...desktopPaths,
  ).trim();

  // Treat commit subjects as text. Do not forward command markup, images
  // or mentions to GitHub Releases or the Settings renderer.
  const changes = log
    .split('\n')
    .filter(Boolean)
    .map(line => {
      const sha = line.slice(0, 40);
      const subject = line
        .slice(41, 301)
        .replace(/\p{Cc}/gu, ' ')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('@', '&#64;')
        .replace(/([\\`*_[\]~])/g, '\\$1');

      return `- ${subject} ([${sha.slice(0, 7)}](https://github.com/${repository}/commit/${sha}))`;
    });

  const compare = `[All changes since ${previous.tag}](https://github.com/${repository}/compare/${previous.tag}...${source})`;

  return changes.length
    ? `### What's new\n\n${changes.join('\n')}\n\n${compare}`
    : compare;
}

function generatedRelease(cwd, source, previous) {
  const {version: current} = packageAt(cwd, source);
  const version = proposedVersion(current, 'patch', previous);
  const notes = automaticNotes(cwd, source, previous, version);
  checkNotes(notes);

  return {version, previous, target: 'desktop', notes};
}

export async function selectCandidate(api, cwd, head, mode, state) {
  const {previous} = state;
  const nightly = mode === 'nightly';

  if (mode === 'prepared') {
    const source = git(
      cwd,
      'log',
      '-1',
      '--first-parent',
      '--format=%H',
      head,
      '--',
      manifest,
    ).trim();

    assert(source, 'Prepare a reviewed release before choosing prepared.');
    const release = releaseAt(cwd, source);
    assert.deepEqual(
      release.previous,
      previous,
      'The published version changed.',
    );

    assertAvailable(release.version, state);

    return {source, release};
  }

  assert(nightly || mode === 'release');
  if (nightly && previous.repository !== repository)
    return {
      skip: 'Publish the first native release on demand before enabling nightlies.',
    };

  const file = join(cwd, manifest);

  if (existsSync(file)) {
    const pending = JSON.parse(readFileSync(file, 'utf8'));

    if (compareVersions(pending.version, versionOf(previous.tag)) > 0) {
      const message = `Reviewed v${pending.version} is pending. Use prepared or recover the original build.`;
      if (nightly) return {skip: message};
      throw new Error(message);
    }
  }

  let source = head;

  if (previous.repository === repository) {
    const from = git(
      cwd,
      'rev-parse',
      '--verify',
      `refs/tags/${previous.tag}^{commit}`,
    ).trim();

    const last = state.native.releases.find(
      r => r.tag_name === previous.tag && !r.draft && !r.prerelease,
    );

    assert.equal(
      last.target_commitish,
      from,
      'The previous release tag has moved.',
    );

    git(cwd, 'merge-base', '--is-ancestor', from, head);
    if (from === head) return {skip: 'This commit is already released.'};

    if (nightly) {
      const skip = 'No new desktop or CLI changes with passing CI.';
      if (!hasChanges(cwd, from, head)) return {skip};
      source = await latestGreen(api, cwd, from, head);
      if (!hasChanges(cwd, from, source)) return {skip};
    }
  }

  const release = generatedRelease(cwd, source, previous);
  assertAvailable(release.version, state);

  return {source, release};
}
