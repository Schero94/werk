import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  type ThreadStarterHost,
  threadAppTool,
} from '../../src/control/capabilities/app/thread-tool.ts';
import {
  type WorktreeHost,
  type WorktreePlan,
  worktreeAppTool,
} from '../../src/control/capabilities/app/worktree-tool.ts';
import type {PolicyContext} from '../../src/control/capabilities/tools/define-tool.ts';

const ctx = {} as PolicyContext;

const worktreeHost = (changes: string[]): WorktreeHost => ({
  async show() {
    return '';
  },
  async plan(): Promise<WorktreePlan> {
    return {
      action: 'create',
      branch: 'riqwan/x',
      base: 'main',
      from: 'Local',
      to: 'x',
      changes,
    };
  },
  async apply() {
    return 'moved';
  },
});

const threadHost: ThreadStarterHost = {
  plan: ({title, prompt}) => ({
    threadId: 't2',
    title,
    prompt,
    projectId: 'p1',
    worktreeId: null,
    placement: 'local',
    places: [
      {
        projectId: 'p1',
        projectName: 'App',
        worktreeId: null,
        placement: 'local',
        name: 'Local',
      },
    ],
  }),
  start: () => 'started',
  check: () => '',
};

const decide = async (
  tool: ReturnType<typeof worktreeAppTool>,
  input: unknown,
) => (await tool.policy.approval?.(input, ctx))?.decision;

const move = {action: 'create', branch: 'riqwan/x'};
const start = {action: 'start', title: 'Fix it', prompt: 'Fix the thing.'};

test('worktree moves ask by default', async () => {
  assert.equal(await decide(worktreeAppTool(worktreeHost([])), move), 'ask');
});

test('worktree moves run without a card when the user allows it', async () => {
  const tool = worktreeAppTool(worktreeHost([]), {autoApprove: () => true});
  assert.equal(await decide(tool, move), 'allow');
});

test('worktree moves with uncommitted changes still ask, so the user decides whether to bring them', async () => {
  const tool = worktreeAppTool(worktreeHost(['a.ts']), {
    autoApprove: () => true,
  });

  assert.equal(await decide(tool, move), 'ask');
});

test('new threads ask by default and start without a card when allowed', async () => {
  assert.equal(await decide(threadAppTool(threadHost), start), 'ask');
  assert.equal(
    await decide(threadAppTool(threadHost, {autoApprove: () => true}), start),
    'allow',
  );
});

test('the setting is read on each call', async () => {
  let on = false;
  const tool = threadAppTool(threadHost, {autoApprove: () => on});
  assert.equal(await decide(tool, {...start}), 'ask');
  on = true;
  assert.equal(await decide(tool, {...start}), 'allow');
});
