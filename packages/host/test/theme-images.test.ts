import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {inlineImages} from '../src/handlers/theme-handlers';

test('inlineImages swaps images in the theme folder for data URLs and leaves the rest', () => {
  const root = mkdtempSync(join(tmpdir(), 'theme-'));
  const folder = join(root, 'mine');
  mkdirSync(join(folder, 'img'), {recursive: true});
  writeFileSync(join(folder, 'img', 'bg.png'), Buffer.from([1, 2, 3]));
  writeFileSync(join(root, 'secret.png'), Buffer.from([4]));

  const css = inlineImages(
    [
      `--a: url("img/bg.png");`,
      `--b: url(https://example.com/x.png);`,
      `--c: url('../secret.png');`,
      `--d: url(missing.png);`,
      `--e: url(data:image/png;base64,AA==);`,
    ].join('\n'),
    folder,
  );

  assert.match(css, /--a: url\('data:image\/png;base64,AQID'\);/);
  assert.match(css, /--b: url\(https:\/\/example\.com\/x\.png\);/);
  assert.match(css, /--c: url\('\.\.\/secret\.png'\);/);
  assert.match(css, /--d: url\(missing\.png\);/);
  assert.match(css, /--e: url\(data:image\/png;base64,AA==\);/);
});
