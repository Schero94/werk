import assert from 'node:assert/strict';
import {readdirSync, readFileSync, statSync} from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

// Shared packages must run in a plain Node host (a headless server, a test), so none of them may import Electron.
const packagesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);

const importsElectron =
  /(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]electron(?:\/[^'"]*)?['"]/;

function* sourceFiles(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) yield* sourceFiles(full);
    else if (/\.(ts|tsx|mts|cts|js|mjs)$/.test(name)) yield full;
  }
}

test('no shared package imports electron', () => {
  const offenders: string[] = [];

  for (const pkg of readdirSync(packagesDir)) {
    const src = path.join(packagesDir, pkg, 'src');

    try {
      statSync(src);
    } catch {
      continue;
    }

    for (const file of sourceFiles(src)) {
      if (importsElectron.test(readFileSync(file, 'utf8')))
        offenders.push(path.relative(packagesDir, file));
    }
  }

  assert.deepEqual(offenders, []);
});
