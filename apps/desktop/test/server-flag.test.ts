import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {serverFlag} from '../src/main/server-flag';

/** settings.json as the host's SettingsStore writes it: flags the user set are kept under `featureFlags`. */
function save(dir: string, flags: Record<string, boolean>): void {
  writeFileSync(
    join(dir, 'settings.json'),
    JSON.stringify({policy: 'ask', featureFlags: flags}),
  );
}

test('the server flag is read from settings, else the fallback', () => {
  const dir = mkdtempSync(join(tmpdir(), 'loop-flag-'));

  assert.equal(serverFlag(dir, false, ''), false, 'no settings: fallback');
  assert.equal(serverFlag(dir, true, ''), true);

  save(dir, {cloud: true});
  assert.equal(serverFlag(dir, true, ''), true, 'not set: fallback');

  save(dir, {server: false});
  assert.equal(serverFlag(dir, true, ''), false, 'the user turned it off');

  save(dir, {server: true});
  assert.equal(serverFlag(dir, false, ''), true, 'the user turned it on');

  assert.equal(serverFlag(dir, true, '0'), false, 'N8N_LOOP_SERVER wins');
  assert.equal(serverFlag(dir, false, '1'), true);
});

test('unreadable settings fall back rather than fail the launch', () => {
  const dir = mkdtempSync(join(tmpdir(), 'loop-flag-'));
  writeFileSync(join(dir, 'settings.json'), '{not json');
  assert.equal(serverFlag(dir, true, ''), true);
});
