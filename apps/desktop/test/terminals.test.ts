import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {
  DEFAULT_TERMINAL_SHELL_CONFIG,
  parseShellArgs,
  TerminalConfigStore,
} from '../src/main/terminal-config.ts';
import {Terminals} from '../src/main/terminals.ts';

test('parseShellArgs handles whitespace, quotes, and escapes', () => {
  assert.deepEqual(parseShellArgs(''), []);
  assert.deepEqual(parseShellArgs('  -l   -i  '), ['-l', '-i']);
  assert.deepEqual(parseShellArgs('-c "echo hello world"'), [
    '-c',
    'echo hello world',
  ]);

  assert.deepEqual(parseShellArgs("-o 'foo bar' --flag=a\\ b"), [
    '-o',
    'foo bar',
    '--flag=a b',
  ]);
});

test('TerminalConfigStore persists and normalizes shell config', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rokura-term-cfg-'));
  const store = new TerminalConfigStore(() => dir);
  assert.deepEqual(store.get(), DEFAULT_TERMINAL_SHELL_CONFIG);

  const saved = store.set({
    shell: '/bin/sh',
    args: '-l',
    startupCommand: 'echo ready',
    env: [{key: 'FOO', value: 'bar'}],
  });

  assert.equal(saved.shell, '/bin/sh');

  const reloaded = new TerminalConfigStore(() => dir);
  assert.deepEqual(reloaded.get(), saved);
});

test('what is written before the shell starts is typed once it does', async () => {
  // A plain shell with no profile to read starts fast, whatever the machine's own shell loads.
  process.env.SHELL = '/bin/sh';
  process.env.HOME = mkdtempSync(join(tmpdir(), 'rokura-home-'));
  let out = '';
  const terminals = new Terminals({
    onData: (_id, data) => void (out += data),
    onExit: () => undefined,
  });

  const id = terminals.start(mkdtempSync(join(tmpdir(), 'rokura-term-')));
  terminals.write(id, 'echo ran-$((40+2))\r');
  terminals.resize(id, 80, 24);

  try {
    const deadline = Date.now() + 10_000;
    while (!out.includes('ran-42') && Date.now() < deadline)
      await new Promise(r => setTimeout(r, 50));
    assert.match(out, /ran-42/);
  } finally {
    terminals.shutdown();
  }
});

test('configured shell, env vars, and startup command are applied on spawn', async () => {
  process.env.HOME = mkdtempSync(join(tmpdir(), 'rokura-home-'));
  let out = '';
  const terminals = new Terminals(
    {
      onData: (_id, data) => void (out += data),
      onExit: () => undefined,
    },
    () => ({
      shell: '/bin/sh',
      args: '',
      startupCommand: 'echo "boot:$LOOP_CUSTOM:$TERM_PROGRAM"',
      env: [{key: 'LOOP_CUSTOM', value: 'hello-hook'}],
    }),
  );

  const id = terminals.start(mkdtempSync(join(tmpdir(), 'rokura-term-')));
  terminals.resize(id, 80, 24);

  try {
    const deadline = Date.now() + 10_000;
    while (!out.includes('boot:hello-hook:n8n Loop') && Date.now() < deadline)
      await new Promise(r => setTimeout(r, 50));
    assert.match(out, /boot:hello-hook:n8n Loop/);
  } finally {
    terminals.shutdown();
  }
});
