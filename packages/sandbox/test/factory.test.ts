import assert from 'node:assert/strict';
import {mkdtempSync, realpathSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import {localSandboxes} from '../src/index.ts';

test('an unisolated factory gives sandboxes on the requested folders, on any OS', async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'rokura-fac-')));
  writeFileSync(path.join(root, 'a.txt'), 'hi');
  const sandbox = localSandboxes('none')({
    mounts: [{name: 'p', path: root}],
    allowNetwork: false,
  });

  assert.equal(sandbox.resolve('a.txt'), path.join(root, 'a.txt'));
  assert.throws(() => sandbox.resolve('../x'), /outside the workspace/);
  assert.match(
    (sandbox as {description?: string}).description ?? '',
    /no OS isolation/,
  );
});
