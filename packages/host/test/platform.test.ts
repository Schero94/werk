import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {delimiter, join} from 'node:path';
import {test} from 'node:test';

import {appendBundledBinToPath, bundledBinDir} from '../src/platform.ts';

test('bundledBinDir resolves to an existing directory containing rg', () => {
  const dir = bundledBinDir();
  assert.ok(dir);
  const bin = process.platform === 'win32' ? 'rg.exe' : 'rg';
  assert.ok(existsSync(join(dir, bin)), `expected ${bin} in ${dir}`);
});

test('appendBundledBinToPath appends once at the end without clobbering existing entries', () => {
  const env: NodeJS.ProcessEnv = {PATH: `/usr/bin${delimiter}/bin`};
  appendBundledBinToPath(env, '/app/bin');
  assert.equal(env.PATH, `/usr/bin${delimiter}/bin${delimiter}/app/bin`);

  // Idempotent when already present.
  appendBundledBinToPath(env, '/app/bin');
  assert.equal(env.PATH, `/usr/bin${delimiter}/bin${delimiter}/app/bin`);
});
