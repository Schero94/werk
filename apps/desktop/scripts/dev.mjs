// Runs electron-vite in watch mode and treats Ctrl+C as a clean exit, so pnpm
// doesn't report ELIFECYCLE / ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL on shutdown.
import {execFileSync, spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';

// macOS labels the Dock icon with the bundle name of the running binary, which in dev is
// node_modules' Electron.app ("Electron"). Rename that bundle so dev shows "n8n Loop" too.
if (process.platform === 'darwin') {
  try {
    const binary = createRequire(import.meta.url)('electron');
    const plist = join(dirname(dirname(binary)), 'Info.plist');

    for (const key of ['CFBundleName', 'CFBundleDisplayName']) {
      try {
        execFileSync('plutil', ['-replace', key, '-string', 'n8n Loop', plist]);
      } catch {}
    }
  } catch {}
}

const child = spawn(
  'electron-vite',
  ['dev', '--watch', ...process.argv.slice(2)],
  {
    stdio: 'inherit',
  },
);

let stopping = false;

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    // The terminal already sends SIGINT to the child too; forward in case it didn't.
    stopping = true;
    if (child.exitCode === null) child.kill(signal);
  });
}

child.on('exit', (code, signal) => {
  if (stopping || signal === 'SIGINT' || signal === 'SIGTERM') process.exit(0);
  process.exit(code ?? 1);
});
