import {execFile} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {delimiter, dirname} from 'node:path';

import {rgPath} from '@vscode/ripgrep';

const PATH_COMMAND = ['-ilc', 'printf "<PATH>%s</PATH>" "$PATH"'];
const SHELL_TIMEOUT_MS = 5_000;

/** Directory containing the bundled `rg` binary, unpacked outside `app.asar` when packaged. */
export function bundledBinDir(): string | undefined {
  if (!rgPath) return undefined;

  return dirname(rgPath.replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked'));
}

/**
 * Appends `dir` (default: the bundled `rg` binary's directory) to `env.PATH` if not already present,
 * so `rg` works even on machines without Homebrew or a system ripgrep install. Appending lets a
 * user's own `rg` take precedence when present.
 */
export function appendBundledBinToPath(
  env: NodeJS.ProcessEnv = process.env,
  dir: string | undefined = bundledBinDir(),
): void {
  if (!dir) return;
  const current = env.PATH ?? '';
  const parts = current ? current.split(delimiter) : [];
  if (parts.includes(dir)) return;
  env.PATH = current ? `${current}${delimiter}${dir}` : dir;
}

function parsePath(out: string): string | undefined {
  return /<PATH>(.*)<\/PATH>/s.exec(out)?.[1]?.trim() || undefined;
}

function readCache(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8').trim() || undefined;
  } catch {
    return undefined;
  }
}

function writeCache(file: string, path: string): void {
  try {
    mkdirSync(dirname(file), {recursive: true});
    writeFileSync(file, path);
  } catch {}
}

/**
 * Hosts started outside a terminal (an app opened from Finder, a service started by launchd or systemd) get a minimal
 * PATH without Homebrew, nvm and the like, so commands such as `npx` aren't found. Takes the PATH the user's login
 * shell sets up. Skip it when the process already has the shell's PATH, e.g. a dev build started from a terminal.
 *
 * An interactive login shell can take a second or more to start (oh-my-zsh, nvm…), so it never blocks startup: the
 * shell runs in the background and its PATH applies to whatever is spawned after it answers. Nothing is spawned at
 * boot (MCP servers start with a session), so in practice everything gets it. With `cacheFile`, the PATH from the
 * last launch is used meanwhile.
 */
export function adoptLoginShellPath(
  env: NodeJS.ProcessEnv = process.env,
  cacheFile?: string,
): void {
  if (process.platform === 'win32') return;
  const shell = env.SHELL || '/bin/zsh';
  const cached = cacheFile ? readCache(cacheFile) : undefined;

  if (cached) {
    env.PATH = cached;
    appendBundledBinToPath(env);
  }

  execFile(
    shell,
    PATH_COMMAND,
    {encoding: 'utf8', timeout: SHELL_TIMEOUT_MS},
    (error, out) => {
      const path = error ? undefined : parsePath(out);
      if (!path) return;
      env.PATH = path;
      appendBundledBinToPath(env);
      if (cacheFile && path !== cached) writeCache(cacheFile, path);
    },
  );
}
