import assert from 'node:assert/strict';
import {it} from 'node:test';

import type {AppContext} from '../src/app-context';
import {projectEvidence} from '../src/issues/project-evidence';

it('keeps the implicit project separate and reads only visible evidence', async () => {
  const project = {
    id: 'p',
    sources: [],
    memoryOff: false,
    groups: [{id: 'g', name: 'Shipping', worktreeIds: ['assigned']}],
    worktrees: ['assigned', 'free'].map(id => ({id, repos: []})),
  };

  const queries: string[] = [];
  const reads: string[] = [];
  const ctx = {
    store: {
      project: () => project,
      threads: [
        {id: 'main'},
        {id: 'other', worktreeId: 'free'},
        {id: 'hidden', worktreeId: 'assigned', privateTo: 'bot'},
        {id: 'archived', worktreeId: 'assigned', archivedAt: 1},
        {id: 'linked', worktreeId: 'assigned', issue: {id: 'ENG-1'}},
      ].map(t => ({...t, projectId: 'p', title: t.id})),
    },
    settings: {secretValues: () => []},
    mcp: {},
    env: {},
    cloudHidden: () => false,
    memory: {
      find: ({scopes}: {scopes: {projectId: string}[]}) => {
        const scope = scopes[0]?.projectId ?? '';
        queries.push(scope);

        return [{text: scope}, {text: 'restricted', visibility: 'team:other'}];
      },
    },
    threads: {
      status: () => 'idle',
      peekHistory: (id: string) => {
        reads.push(id);

        return [
          {role: 'assistant', content: 'Done.'},
          {
            role: 'assistant',
            content: [{type: 'tool-call', input: 'not for display'}],
          },
        ];
      },
    },
  } as unknown as AppContext;

  await assert.rejects(projectEvidence(ctx, 'p', 'missing'), /not found/);
  const selected = await projectEvidence(ctx, 'p', 'g');
  assert.deepEqual(reads, ['linked']);
  assert.deepEqual(selected.memories, ['group:p:g', 'p']);
  assert.equal(selected.threads[0]?.latest, 'Done.');
  assert.equal(selected.threads[0]?.issueId, 'ENG-1');
  project.memoryOff = true;
  const implicit = await projectEvidence(ctx, 'p', 'default');
  assert.deepEqual(queries, ['group:p:g', 'p']);
  assert.deepEqual(
    implicit.worktrees.map(w => w.id),
    ['main', 'free'],
  );

  assert.deepEqual(
    implicit.threads.map(t => t.id),
    ['main', 'other'],
  );
});
