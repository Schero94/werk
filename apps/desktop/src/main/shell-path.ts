import {execFileSync} from 'node:child_process';

import {app} from 'electron';

/**
 * Apps opened from Finder or a desktop launcher get a minimal PATH without Homebrew, nvm and the
 * like, so commands such as `npx` aren't found. Takes the PATH the user's login shell sets up.
 */
export function adoptLoginShellPath(): void {
  if (process.platform === 'win32' || !app.isPackaged) return;

  try {
    const out = execFileSync(
      process.env.SHELL || '/bin/zsh',
      ['-ilc', 'printf "<PATH>%s</PATH>" "$PATH"'],
      {
        encoding: 'utf8',
        timeout: 5_000,
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );

    const path = /<PATH>(.*)<\/PATH>/s.exec(out)?.[1]?.trim();
    if (path) process.env.PATH = path;
  } catch {}
}
