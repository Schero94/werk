import {copyFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

import {defineConfig} from 'vite';

const root = dirname(fileURLToPath(import.meta.url));

// A static landing page. Relative asset paths, so dist/ works from any host or subfolder.
export default defineConfig({
  base: './',
  plugins: [
    {
      name: 'copy-third-party-notices',
      closeBundle() {
        copyFileSync(
          resolve(root, '../../THIRD_PARTY_NOTICES.txt'),
          resolve(root, 'dist/THIRD_PARTY_NOTICES.txt'),
        );
      },
    },
  ],
});
