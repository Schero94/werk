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

test('a keymap file gives its map and unmap calls in order', async () => {
  const run = await runKeymap(`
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

test('the file is TypeScript and a program: types, loops and the platform', async () => {
  const run = await runKeymap(`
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

test('a file that fails changes no keys and says where it failed', async () => {
  const thrown = await runKeymap(`map(']', 'thread.next');\n\nnope();`);
  assert.deepEqual(thrown.ops, []);
  assert.match(thrown.error ?? '', /nope is not defined \(line 3\)/);

  const syntax = await runKeymap(`map(']', 'thread.next');\nmap(`);
  assert.deepEqual(syntax.ops, []);
  assert.match(syntax.error ?? '', /\(line 2\)/);

  const wrong = await runKeymap(`map(']');`);
  assert.deepEqual(wrong.ops, []);
  assert.match(wrong.error ?? '', /takes two strings.*\(line 1\)/);
});

test("the file has none of Node's and can't run forever", async () => {
  for (const source of [
    `require('node:fs')`,
    `process.exit(1)`,
    `import {readFileSync} from 'node:fs';`,
  ])
    assert.ok((await runKeymap(source)).error, source);

  assert.match((await runKeymap(`while (true) {}`)).error ?? '', /timed out/);
  // The calls are read back by turning them into text, which the file can change.
  assert.match(
    (
      await runKeymap(
        `Object.defineProperty(Array.prototype, 'toJSON', {value() { while (true) {} }}); map('a', 'palette.open');`,
      )
    ).error ?? '',
    /timed out/,
  );
});

test('a loop left to run after the file has ended never holds up the host', async () => {
  for (const source of [
    `map('a', 'palette.open'); (async () => { await 0; while (true) {} })();`,
    `map('a', 'palette.open'); Promise.resolve().then(function again() { return Promise.resolve().then(again); });`,
  ]) {
    const started = Date.now();
    // What the file asked for before it ended still counts; the loop is stopped with its thread.
    assert.deepEqual(await runKeymap(source), {
      ops: [{op: 'map', keys: 'a', command: 'palette.open'}],
    });

    assert.ok(Date.now() - started < 1500, source);
  }
});

test('a file that takes all the memory it can is stopped', async () => {
  const run = await runKeymap(
    `const all = []; for (;;) all.push(new Array(1e6).fill(all.length));`,
  );

  assert.deepEqual(run.ops, []);
  assert.ok(run.error);
});

test("map and unmap lead to nothing of the host's", async () => {
  const run = await runKeymap(`
    map('a', typeof map.constructor('return this')().process);
    map('b', typeof unmap.constructor.constructor('return globalThis.require')());
    map('c', this.constructor.constructor('return typeof process')());
  `);

  assert.equal(run.error, undefined);
  assert.deepEqual(
    run.ops.map(op => op.op === 'map' && op.command),
    ['undefined', 'undefined', 'undefined'],
  );
});

test('the file can neither replace how its calls are read nor give back other things', async () => {
  assert.deepEqual(
    await runKeymap(
      `globalThis.__keymapOps = () => '[{"op":"map"}]'; map('a', 'palette.open');`,
    ),
    {ops: [{op: 'map', keys: 'a', command: 'palette.open'}]},
  );

  assert.ok(
    (
      await runKeymap(
        `Object.defineProperty(globalThis, '__keymapOps', {value: () => '1'});`,
      )
    ).error,
  );

  const pushed = await runKeymap(
    `Array.prototype.push = function () { this[this.length] = {op: 'drop', keys: 1}; }; map('a', 'palette.open');`,
  );

  assert.deepEqual(pushed.ops, []);
  assert.match(pushed.error ?? '', /other than its calls/);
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
  const typesNow = () => readFileSync(typesFile, 'utf8');
  assert.match(typesNow(), /^\/\/ Written by n8n Loop.*\n\n\/\/ v1$/);

  // The file is the user's from then on; the types follow the app.
  await handlers.keymap({starter: '// not this', types: '// v2'});
  assert.equal(readFileSync(file, 'utf8'), '// mine');
  assert.match(typesNow(), /\n\/\/ v2$/);

  await handlers.openKeymap({starter: '// nor this', types: '// v3'});
  assert.equal(readFileSync(file, 'utf8'), '// mine');
  assert.match(typesNow(), /\n\/\/ v3$/);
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

test("types the app didn't write are left as they are", async t => {
  const home = ownHome(t);
  const typesFile = join(home, 'keymap.d.ts');
  writeFileSync(typesFile, '// my own declarations');

  const handlers = keymapHandlers({
    env: {desktop: {}},
    events: {push: () => {}},
  } as unknown as Deps);

  await handlers.keymap({starter: '// mine', types: '// v1'});
  assert.equal(readFileSync(typesFile, 'utf8'), '// my own declarations');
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

test('no file is no keys, and a file is read where it is', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'keymap-'));
  const path = join(dir, 'keymap.ts');
  assert.deepEqual(await readKeymap(path), {path, ops: []});

  writeFileSync(path, `map('Space p', 'palette.open');`);

  assert.deepEqual(await readKeymap(path), {
    path,
    ops: [{op: 'map', keys: 'Space p', command: 'palette.open'}],
  });
});
