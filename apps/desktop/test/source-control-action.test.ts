import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  sourceControlAction,
  sourceControlMenuItems,
} from '../src/renderer/src/features/changes/source-control-action.ts';

const base = {
  hasUnstaged: false,
  hasStaged: false,
  canCommit: false,
  hasUpstream: true,
  ahead: 0,
  behind: 0,
  isDefaultBranch: true,
  hasPr: null as boolean | null,
};

test('staged changes mean Commit, disabled until a message makes it committable', () => {
  assert.deepEqual(
    sourceControlAction({...base, hasStaged: true, canCommit: false}),
    {kind: 'commit', label: 'Commit', disabled: true},
  );

  assert.deepEqual(
    sourceControlAction({...base, hasStaged: true, canCommit: true}),
    {kind: 'commit', label: 'Commit', disabled: false},
  );
});

test('unstaged changes with nothing staged mean Stage all', () => {
  assert.deepEqual(sourceControlAction({...base, hasUnstaged: true}), {
    kind: 'stage-all',
    label: 'Stage all',
    disabled: false,
  });
});

test('staged takes priority over unstaged', () => {
  assert.equal(
    sourceControlAction({
      ...base,
      hasUnstaged: true,
      hasStaged: true,
      canCommit: true,
    }).kind,
    'commit',
  );
});

test('nothing to commit and no upstream means Publish branch', () => {
  assert.equal(
    sourceControlAction({...base, hasUpstream: false}).kind,
    'publish',
  );
});

test('ahead and behind pick Sync, ahead-only picks Push, behind-only picks Pull', () => {
  assert.equal(
    sourceControlAction({...base, ahead: 2, behind: 3}).kind,
    'sync',
  );

  assert.equal(sourceControlAction({...base, ahead: 2}).kind, 'push');
  assert.equal(sourceControlAction({...base, behind: 3}).kind, 'pull');
});

test('clean, up to date, non-default branch with no PR offers Create PR', () => {
  assert.equal(
    sourceControlAction({...base, isDefaultBranch: false, hasPr: false}).kind,
    'create-pr',
  );
});

test('clean and up to date otherwise has nothing to do', () => {
  assert.deepEqual(sourceControlAction(base), {
    kind: 'none',
    label: 'Up to date',
    disabled: true,
  });

  // A default branch never offers Create PR, even with no PR on record.
  assert.equal(
    sourceControlAction({...base, isDefaultBranch: true, hasPr: false}).kind,
    'none',
  );

  // Not knowing whether there's a PR yet doesn't offer Create PR either.
  assert.equal(
    sourceControlAction({...base, isDefaultBranch: false, hasPr: null}).kind,
    'none',
  );
});

test('menu items list only what the state allows, skipping whatever is already the main action', () => {
  assert.deepEqual(
    sourceControlMenuItems({
      hasStaged: true,
      canCommit: true,
      hasUpstream: true,
      main: 'stage-all',
    }),
    ['commit', 'commit-push', 'push', 'pull', 'fetch'],
  );

  assert.deepEqual(
    sourceControlMenuItems({
      hasStaged: false,
      canCommit: false,
      hasUpstream: false,
      main: 'publish',
    }),
    [],
  );

  assert.deepEqual(
    sourceControlMenuItems({
      hasStaged: false,
      canCommit: false,
      hasUpstream: true,
      main: 'push',
    }),
    ['pull', 'fetch'],
  );
});
