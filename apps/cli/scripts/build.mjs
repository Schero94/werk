import {chmodSync, mkdirSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

import {build} from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outfile = resolve(root, 'dist/loop.mjs');

mkdirSync(dirname(outfile), {recursive: true});

await build({
  entryPoints: [resolve(root, 'src/index.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: false,
  logLevel: 'info',
  banner: {
    js: [
      '#!/usr/bin/env node',
      'import {createRequire as __loopCreateRequire} from "node:module";',
      'const require = __loopCreateRequire(import.meta.url);',
    ].join('\n'),
  },
});

chmodSync(outfile, 0o755);
