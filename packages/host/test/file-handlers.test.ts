import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after, beforeEach, test} from 'node:test';

import type {AppContext} from '../src/app-context.ts';
import {fileHandlers} from '../src/handlers/file-handlers.ts';
import {UserEdits} from '../src/threads/user-edits.ts';

const dir = mkdtempSync(join(tmpdir(), 'rokura-file-handlers-'));
const root = join(dir, 'app');

after(() => rmSync(dir, {recursive: true, force: true}));

beforeEach(() => {
  rmSync(root, {recursive: true, force: true});
  mkdirSync(root, {recursive: true});
  writeFileSync(join(root, 'README.md'), '# app\n');
});

/** The handlers over one local folder, "app", open in thread t1. */
function setup() {
  const userEdits = new UserEdits();
  const store = {
    activeProjectId: 'p1',
    activeThreadId: 't1',
    project: () => ({id: 'p1'}),
    placement: () => 'local',
    mounts: () => [{name: 'app', path: root}],
    thread: () => ({placement: 'local'}),
  };

  const all = fileHandlers({
    store,
    cloud: {},
    env: {},
    fileWatch: {},
    previewStage: {},
    userEdits,
  } as unknown as Pick<
    AppContext,
    'store' | 'cloud' | 'env' | 'fileWatch' | 'previewStage' | 'userEdits'
  >);

  // Handlers may answer synchronously; these always do it as a promise, for assert.rejects.
  const handlers = {
    saveFile: async (...args: Parameters<typeof all.saveFile>) =>
      all.saveFile(...args),
  };

  return {handlers, userEdits};
}

test('saving with null creates the file and the folders above it', async () => {
  const {handlers, userEdits} = setup();
  const res = await handlers.saveFile(
    'app/src/lib/new.ts',
    'export {};\n',
    null,
  );

  assert.deepEqual(res, {saved: true});
  assert.equal(
    readFileSync(join(root, 'src/lib/new.ts'), 'utf8'),
    'export {};\n',
  );

  assert.deepEqual(userEdits.list('t1'), [
    {path: 'src/lib/new.ts', created: true},
  ]);
});

test('an empty new file is created', async () => {
  const {handlers} = setup();
  assert.deepEqual(await handlers.saveFile('app/.gitkeep', '', null), {
    saved: true,
  });

  assert.equal(readFileSync(join(root, '.gitkeep'), 'utf8'), '');
});

test('creating over a file that is there by now writes nothing and returns it', async () => {
  const {handlers, userEdits} = setup();
  writeFileSync(join(root, 'agent.ts'), 'from the agent\n');
  const res = await handlers.saveFile('app/agent.ts', 'mine\n', null);
  assert.deepEqual(res, {saved: false, text: 'from the agent\n'});
  assert.equal(
    readFileSync(join(root, 'agent.ts'), 'utf8'),
    'from the agent\n',
  );

  assert.deepEqual(userEdits.list('t1'), []);

  // Keep mine: saved over the agent's version, which is what the file holds.
  assert.deepEqual(
    await handlers.saveFile('app/agent.ts', 'mine\n', 'from the agent\n'),
    {saved: true},
  );

  assert.equal(readFileSync(join(root, 'agent.ts'), 'utf8'), 'mine\n');
});

test('creating where a folder is refuses', async () => {
  const {handlers} = setup();
  mkdirSync(join(root, 'src'));
  await assert.rejects(handlers.saveFile('app/src', 'x', null), /is a folder/);
});

test('a new file outside the project is refused', async () => {
  const {handlers} = setup();
  // Read as a path inside the folder (as the agent's paths are), which lands inside it, never above.
  await handlers.saveFile('app/../escaped.ts', 'x', null);
  assert.equal(existsSync(join(dir, 'escaped.ts')), false);
  await assert.rejects(
    handlers.saveFile('../../escaped.ts', 'x', null),
    /isn't in this project/,
  );

  await assert.rejects(
    handlers.saveFile(join(dir, 'escaped.ts'), 'x', null),
    /isn't in this project/,
  );

  assert.equal(existsSync(join(dir, 'escaped.ts')), false);
});

test('saving an existing file still needs it to exist', async () => {
  const {handlers} = setup();
  await assert.rejects(
    handlers.saveFile('app/missing.ts', 'x', ''),
    /isn't in this project/,
  );

  assert.equal(existsSync(join(root, 'missing.ts')), false);
});

test('a created file stays noted as created when saved again', async () => {
  const {handlers, userEdits} = setup();
  await handlers.saveFile('app/new.md', 'one', null);
  await handlers.saveFile('app/new.md', 'two', 'one');
  await handlers.saveFile('app/README.md', '# changed\n', '# app\n');
  assert.deepEqual(userEdits.list('t1'), [
    {path: 'new.md', created: true},
    {path: 'README.md', created: false},
  ]);

  const text = await userEdits.guidance('t1').sections![0]!.refreshContext!();
  assert.match(String(text), /- new\.md \(created\)\n- README\.md$/);
});
