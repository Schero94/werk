import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {
  keymapDir,
  keymapHandlers,
  readKeymap,
  runKeymap,
} from '../src/handlers/keymap-handlers';

type Deps = Parameters<typeof keymapHandlers>[0];

test('a keymap file gives its map and unmap calls in order', () => {
  const run = runKeymap(`
    map('Space p', 'palette.open');
    unmap('H');
    unmap('o', 'mode.insert');
  `);

  assert.deepEqual(run, {
    ops: [
      {op: 'map', keys: 'Space p', command: 'palette.open'},
      {op: 'unmap', keys: 'H'},
      {op: 'unmap', keys: 'o', command: 'mode.insert'},
    ],
  });
});

test('the file is TypeScript and a program: types, loops and the platform', () => {
  const run = runKeymap(`
    const threads: Record<string, string> = {']': 'thread.next', '[': 'thread.previous'};
    for (const [keys, command] of Object.entries(threads)) map(keys, command);
    if (platform === ${JSON.stringify(process.platform)}) map('  Space   t ', 'terminal.toggle' as string);
  `);

  assert.equal(run.error, undefined);
  assert.deepEqual(run.ops, [
    {op: 'map', keys: ']', command: 'thread.next'},
    {op: 'map', keys: '[', command: 'thread.previous'},
    {op: 'map', keys: 'Space t', command: 'terminal.toggle'},
  ]);
});

test('a file that fails changes no keys and says where it failed', () => {
  const thrown = runKeymap(`map(']', 'thread.next');\n\nnope();`);
  assert.deepEqual(thrown.ops, []);
  assert.match(thrown.error ?? '', /nope is not defined \(line 3\)/);

  const syntax = runKeymap(`map(']', 'thread.next');\nmap(`);
  assert.deepEqual(syntax.ops, []);
  assert.match(syntax.error ?? '', /\(line 2\)/);

  const wrong = runKeymap(`map(']');`);
  assert.deepEqual(wrong.ops, []);
  assert.match(wrong.error ?? '', /takes two strings.*\(line 1\)/);
});

test("the file has none of Node's and can't run forever", () => {
  for (const source of [
    `require('node:fs')`,
    `process.exit(1)`,
    `import {readFileSync} from 'node:fs';`,
  ])
    assert.ok(runKeymap(source).error, source);

  assert.match(runKeymap(`while (true) {}`).error ?? '', /timed out/);
});

/** A home folder of the test's own, in place of the user's for as long as the test runs. */
function ownHome(t: {after(fn: () => void): void}): string {
  const home = mkdtempSync(join(tmpdir(), 'keymap-home-'));
  const before = process.env.N8N_LOOP_HOME;
  process.env.N8N_LOOP_HOME = home;

  t.after(() => {
    if (before === undefined) delete process.env.N8N_LOOP_HOME;
    else process.env.N8N_LOOP_HOME = before;
  });

  return home;
}

test("there's always a file: made when asked for, never written over, and a save is told to the window", async t => {
  const home = ownHome(t);

  const opened: string[] = [];
  const shown: string[] = [];

  let refuses = '';

  let saved = () => {};

  const handlers = keymapHandlers({
    env: {
      desktop: {
        openPath: async (path: string) => (opened.push(path), refuses),
        showItemInFolder: (path: string) => shown.push(path),
      },
    },
    events: {push: (name: string) => name === 'keymapChanged' && saved()},
  } as unknown as Deps);

  const file = join(home, 'keymap.ts');
  const typesFile = join(home, 'keymap.d.ts');

  // Nobody opened it: asking for the keys is enough to have a file to edit.
  assert.deepEqual(
    await handlers.keymap({starter: '// mine', types: '// v1'}),
    {path: file, ops: []},
  );

  assert.equal(readFileSync(file, 'utf8'), '// mine');
  assert.equal(readFileSync(typesFile, 'utf8'), '// v1');

  // The file is the user's from then on; the types follow the app.
  await handlers.keymap({starter: '// not this', types: '// v2'});
  assert.equal(readFileSync(file, 'utf8'), '// mine');
  assert.equal(readFileSync(typesFile, 'utf8'), '// v2');

  await handlers.openKeymap({starter: '// nor this', types: '// v3'});
  assert.equal(readFileSync(file, 'utf8'), '// mine');
  assert.equal(readFileSync(typesFile, 'utf8'), '// v3');
  assert.deepEqual(opened, [file]);
  assert.deepEqual(shown, []);

  // Nothing opens it: it's shown in its folder instead.
  refuses = 'No application knows how to open it';
  await handlers.openKeymap({starter: '', types: '// v3'});
  assert.deepEqual(shown, [file]);
  refuses = '';

  const change = new Promise<void>(resolve => (saved = resolve));
  writeFileSync(file, `map(']', 'thread.next');`);
  await change;

  assert.deepEqual(
    (await handlers.keymap({starter: '// not this', types: '// v3'})).ops,
    [{op: 'map', keys: ']', command: 'thread.next'}],
  );

  // Thrown away, it's back the next time the keys are asked for, as it first was.
  rmSync(file);

  assert.deepEqual(
    await handlers.keymap({starter: '// again', types: '// v3'}),
    {path: file, ops: []},
  );

  assert.equal(readFileSync(file, 'utf8'), '// again');
});

test("a host that serves others makes and runs nobody's file", async t => {
  const home = ownHome(t);

  const handlers = keymapHandlers({
    env: {cloudOnly: true},
    events: {push: () => {}},
  } as unknown as Deps);

  assert.deepEqual(await handlers.keymap({starter: '// mine', types: ''}), {
    path: '',
    ops: [],
  });

  assert.equal(existsSync(join(home, 'keymap.ts')), false);

  await assert.rejects(async () =>
    handlers.openKeymap({starter: '', types: ''}),
  );
});

test('the keymap lives with the config, unless the home was moved', () => {
  const home = join(tmpdir(), 'nobody');

  assert.equal(keymapDir({XDG_CONFIG_HOME: '/x/config'}), '/x/config/loop');
  assert.match(keymapDir({}), /[/\\]\.config[/\\]loop$/);

  assert.equal(
    keymapDir({N8N_LOOP_CONFIG_HOME: '/mine', N8N_LOOP_HOME: home}),
    '/mine',
  );

  const before = process.env.N8N_LOOP_HOME;
  process.env.N8N_LOOP_HOME = home;

  try {
    assert.equal(keymapDir({N8N_LOOP_HOME: home}), home);
  } finally {
    if (before === undefined) delete process.env.N8N_LOOP_HOME;
    else process.env.N8N_LOOP_HOME = before;
  }
});

test('no file is no keys, and a file is read where it is', () => {
  const dir = mkdtempSync(join(tmpdir(), 'keymap-'));
  const path = join(dir, 'keymap.ts');
  assert.deepEqual(readKeymap(path), {path, ops: []});

  writeFileSync(path, `map('Space p', 'palette.open');`);

  assert.deepEqual(readKeymap(path), {
    path,
    ops: [{op: 'map', keys: 'Space p', command: 'palette.open'}],
  });
});
