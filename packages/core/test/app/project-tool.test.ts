import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  otherPlaceNotes,
  type OtherPlace,
  placesWorked,
} from '../../src/control/capabilities/app/project-tool.ts';

test('writes, working folders and cd targets count; reads and relative cds do not', () => {
  assert.deepEqual(
    placesWorked([
      {tool: 'read_file', input: {path: '/elsewhere/a.ts'}},
      {tool: 'search', input: {pattern: 'x', path: '/elsewhere'}},
      {tool: 'edit_file', input: {path: '/other/a.ts'}},
      {tool: 'write_file', input: {path: '~/p/b.ts'}},
      {tool: 'multi_edit', input: {path: 'src/c.ts'}},
      {
        tool: 'run_command',
        input: {
          command: 'cd "/repo/x" && pnpm test; cd src && ls; git -C ~/y status',
          cwd: '/w',
        },
      },
    ]),
    ['/other/a.ts', '~/p/b.ts', 'src/c.ts', '/w', '/repo/x', '~/y'],
  );
});

const rokura: OtherPlace = {
  kind: 'project',
  path: '/Projects/rokura/a.ts',
  name: 'rokura',
  here: 'the Data project',
};

test('the note names the project and the call to offer the move', async () => {
  const source = otherPlaceNotes({
    placeOf: p => (p.startsWith('/Projects/rokura') ? rokura : undefined),
  });

  const note = await source.check({
    moment: 'step',
    calls: [
      {tool: 'edit_file', input: {path: 'here.ts'}},
      {tool: 'edit_file', input: {path: '/Projects/rokura/a.ts'}},
    ],
  });

  assert.ok(note);
  assert.match(note.text, /user's rokura project/);
  assert.match(note.text, /loop_project/);
  assert.match(note.text, /don't offer again/);
});

test('a worktree points at loop_worktree switch', async () => {
  const source = otherPlaceNotes({
    placeOf: () => ({
      kind: 'worktree',
      path: '/wt/a.ts',
      name: 'the fix-login worktree',
      to: 'fix-login',
      here: 'your main checkout',
    }),
  });

  const note = await source.check({
    moment: 'step',
    calls: [{tool: 'write_file', input: {path: '/wt/a.ts'}}],
  });

  assert.match(note!.text, /loop_worktree.*"switch".*"fix-login"/);
});

test('told once in a thread, whichever place comes up next', async () => {
  const source = otherPlaceNotes({placeOf: () => rokura});
  const calls = [{tool: 'edit_file', input: {path: '/Projects/rokura/a.ts'}}];

  assert.equal(
    await source.check({moment: 'step', calls, last: 'project'}),
    undefined,
  );

  assert.equal(
    await source.check({moment: 'step', calls, last: 'worktree'}),
    undefined,
  );
});

test('nothing when every path is where the thread works', async () => {
  const source = otherPlaceNotes({placeOf: () => undefined});

  assert.equal(
    await source.check({
      moment: 'step',
      calls: [{tool: 'edit_file', input: {path: '/mine/a.ts'}}],
    }),
    undefined,
  );
});
