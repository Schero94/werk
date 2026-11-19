import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mock, test} from 'node:test';

import {
  coalesce,
  FileWatch,
  isIgnoredChange,
  parentDir,
} from '../src/file-watch.ts';

test('changes inside .git and node_modules are ignored', () => {
  assert.ok(isIgnoredChange('.git/index.lock'));
  assert.ok(isIgnoredChange('web/node_modules/x/y.js'));
  assert.ok(isIgnoredChange('src/.DS_Store'));
  assert.ok(!isIgnoredChange('src/.gitignore'));
  assert.ok(!isIgnoredChange('src/node_modules_notes.md'));
});

test('parentDir gives the tree path of the folder holding a change', () => {
  assert.equal(parentDir('app', 'a.txt'), 'app');
  assert.equal(parentDir('app', 'src\\lib\\a.txt'), 'app/src/lib');
});

test('coalesce pushes each folder once, after the debounce', () => {
  mock.timers.enable({apis: ['setTimeout']});
  const seen: string[][] = [];
  const c = coalesce(100, dirs => seen.push(dirs));

  c.add('app/src');
  mock.timers.tick(60);
  c.add('app/src');
  c.add('app');
  mock.timers.tick(39);
  assert.deepEqual(seen, []);
  mock.timers.tick(1);
  assert.deepEqual(seen, [['app/src', 'app']]);

  c.add('app');
  c.cancel();
  mock.timers.tick(200);
  assert.equal(seen.length, 1);
  mock.timers.reset();
});

test('FileWatch reports the folder of a new file, not churn in .git', async () => {
  const root = mkdtempSync(join(tmpdir(), 'filewatch-'));
  mkdirSync(join(root, 'sub'));
  mkdirSync(join(root, '.git'));
  const seen: string[][] = [];
  const watch = new FileWatch(
    dirs => seen.push(dirs),
    () => {},
  );

  try {
    watch.start([{name: 'app', abs: root}]);

    // Under load macOS can start watching late and miss a single write, so write until the change shows (5s at most).
    for (let i = 0; i < 50 && !seen.flat().includes('app/sub'); i++) {
      writeFileSync(join(root, '.git', 'HEAD'), String(i));
      writeFileSync(join(root, 'sub', 'a.txt'), String(i));
      await new Promise(r => setTimeout(r, 100));
    }

    // macOS also reports `sub` itself changing, so `app` may come too.
    const dirs = seen.flat();
    assert.ok(dirs.includes('app/sub'), String(dirs));
    assert.ok(!dirs.includes('app/.git'), String(dirs));
  } finally {
    watch.stop();
    rmSync(root, {recursive: true});
  }
});

test('FileWatch.start throws for a folder that is gone', () => {
  const watch = new FileWatch(
    () => {},
    () => {},
  );

  assert.throws(() => watch.start([{name: 'a', abs: '/no/such/folder'}]));
});
