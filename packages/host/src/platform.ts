import {execFileSync} from 'node:child_process';

/**
 * Hosts started outside a terminal (an app opened from Finder, a service started by launchd or systemd) get a minimal
 * PATH without Homebrew, nvm and the like, so commands such as `npx` aren't found. Takes the PATH the user's login
 * shell sets up. Skip it when the process already has the shell's PATH, e.g. a dev build started from a terminal.
 */
export function adoptLoginShellPath(
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (process.platform === 'win32') return;

  try {
    const out = execFileSync(
      env.SHELL || '/bin/zsh',
      ['-ilc', 'printf "<PATH>%s</PATH>" "$PATH"'],
      {
        encoding: 'utf8',
        timeout: 5_000,
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );

    const path = /<PATH>(.*)<\/PATH>/s.exec(out)?.[1]?.trim();
    if (path) env.PATH = path;
  } catch {}
}
