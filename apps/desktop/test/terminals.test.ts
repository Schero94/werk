import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {Terminals} from '../src/main/terminals.ts';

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
