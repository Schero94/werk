import assert from 'node:assert/strict';
import {test} from 'node:test';

import {APP_TOOLS} from '@n8n-loop/protocol';

import {appTools} from '../../src/control/capabilities/app/app-tools.ts';
import type {WorktreeHost} from '../../src/control/capabilities/app/worktree-tool.ts';

const worktree: WorktreeHost = {
  async show() {
    throw new Error('not used');
  },
  async plan() {
    throw new Error('not used');
  },
  async apply() {
    throw new Error('not used');
  },
};

test('worktrees are the default, but current requests and saved preferences take priority', () => {
  const provider = appTools({worktree});
  const body = provider.sections?.find(section => section.slot === 'app')?.body;
  assert.ok(body);
  assert.match(body, /use a worktree by default unless the user asks/);
  assert.match(body, /current request first, then their saved preference/);
  assert.match(body, /use git switch or git checkout there instead/);
  assert.match(
    body,
    /preserve uncommitted work; don't force a switch or discard changes/,
  );

  assert.ok(body.includes(`move this thread with ${APP_TOOLS.worktree}`));
  assert.match(body, /instead of running git worktree add yourself/);
  assert.match(body, /approves the worktree move on a card/);
});

test('hosts without app tools do not get worktree guidance', () => {
  const provider = appTools({});
  assert.equal(provider.sections, undefined);
  assert.equal(provider.deferred, undefined);
});
