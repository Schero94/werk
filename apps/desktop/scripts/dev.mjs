// Runs electron-vite in watch mode and treats Ctrl+C as a clean exit, so pnpm
// doesn't report ELIFECYCLE / ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL on shutdown.
import {spawn} from 'node:child_process';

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
