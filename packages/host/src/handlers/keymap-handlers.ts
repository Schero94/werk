import {
  type FSWatcher,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';
import {createContext, Script} from 'node:vm';

import {loopHome} from '@n8n-loop/mcp';
import type {KeymapOp, UserKeymap} from '@n8n-loop/protocol/host-api/ipc';

import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';
import {requireDesktop} from '../env';

type KeymapDeps = Pick<AppContext, 'env' | 'events'>;

const FILE = 'keymap.ts';
/** What the editor reads the file's `map`, `unmap` and command names from. */
const TYPES_FILE = 'keymap.d.ts';
/** Bigger files are skipped: a keymap is a page of `map` calls. */
const MAX_BYTES = 64 * 1024;
const MAX_OPS = 1000;
/** A keymap that hasn't finished by now is stuck in a loop. */
const RUN_MS = 250;

/**
 * The folder the keymap lives in, where an editor's config would: `$XDG_CONFIG_HOME/loop`, or `~/.config/loop`.
 * `N8N_LOOP_CONFIG_HOME` moves it. A home moved with `N8N_LOOP_HOME` (tests, loopctl, the dev build's own) takes the
 * keymap with it, so a run kept apart from the user's files never reads or writes theirs.
 */
export function keymapDir(env: NodeJS.ProcessEnv = process.env): string {
  const set = env.N8N_LOOP_CONFIG_HOME?.trim();
  if (set) return set;
  if (env.N8N_LOOP_HOME || env.ROKURA_HOME) return loopHome();
  const config = env.XDG_CONFIG_HOME?.trim() || join(homedir(), '.config');

  return join(config, 'loop');
}

const keymapFile = (): string => join(keymapDir(), FILE);

const keysOf = (value: unknown) =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';

/** An error's message with the file's line, which a script's errors carry in different places. */
function describe(err: unknown): string {
  // An error thrown inside the script is its context's Error, not this one's: read it by shape.
  const {message, stack} = (err ?? {}) as {message?: unknown; stack?: unknown};
  const text = typeof message === 'string' ? message : String(err);
  const trace = typeof stack === 'string' ? stack : '';
  const line = /keymap\.ts:(\d+)/.exec(trace) ?? /^:(\d+)/.exec(trace);

  return line ? `${text} (line ${line[1]})` : text;
}

/**
 * Runs a keymap file and returns what it asked for, in order. The file is TypeScript with its types taken off, run as
 * a script with `map`, `unmap` and `platform` and nothing of Node's: enough to keep a keymap from reaching for the
 * disk by accident, not a wall against a file that means harm. It's the user's own, like a shell profile.
 */
export function runKeymap(source: string): Pick<UserKeymap, 'ops' | 'error'> {
  const ops: KeymapOp[] = [];

  const add = (op: KeymapOp) => {
    if (ops.length >= MAX_OPS)
      throw new RangeError(`More than ${MAX_OPS} map and unmap calls`);

    ops.push(op);
  };

  const sandbox: Record<string, unknown> = Object.assign(Object.create(null), {
    map(keys: unknown, command: unknown) {
      if (!keysOf(keys) || !keysOf(command))
        throw new TypeError(
          "map(keys, command) takes two strings, like map('Space p', 'palette.open')",
        );

      add({op: 'map', keys: keysOf(keys), command: keysOf(command)});
    },
    unmap(keys: unknown, command?: unknown) {
      if (!keysOf(keys) || (command !== undefined && !keysOf(command)))
        throw new TypeError(
          "unmap(keys, command?) takes strings, like unmap('H')",
        );

      add({
        op: 'unmap',
        keys: keysOf(keys),
        ...(command === undefined ? {} : {command: keysOf(command)}),
      });
    },
    platform: process.platform,
  });

  try {
    const script = new Script(stripTypeScriptTypes(source, {mode: 'strip'}), {
      filename: FILE,
    });

    script.runInContext(createContext(sandbox), {timeout: RUN_MS});

    return {ops};
  } catch (err) {
    // A file that stops halfway changes no keys, so half a keymap is never the one in use.
    return {ops: [], error: describe(err)};
  }
}

/**
 * Puts the user's file where it's looked for when there's none, so there's always one to edit, and its types beside
 * it. The types are written again whenever they differ: the commands they name are this version of the app's. A
 * file that's there is the user's, and never written over.
 */
function ensureKeymap(file: string, starter: string, types: string): void {
  const typesFile = join(dirname(file), TYPES_FILE);
  mkdirSync(dirname(file), {recursive: true});
  if (!existsSync(file)) writeFileSync(file, starter);

  if (!existsSync(typesFile) || readFileSync(typesFile, 'utf8') !== types)
    writeFileSync(typesFile, types);
}

/** The user's keymap as it is on disk now; no keys when there's no file. */
export function readKeymap(path: string = keymapFile()): UserKeymap {
  if (!existsSync(path)) return {path, ops: []};

  try {
    if (statSync(path).size > MAX_BYTES)
      return {path, ops: [], error: `${FILE} is over ${MAX_BYTES / 1024} KB`};

    return {path, ...runKeymap(readFileSync(path, 'utf8'))};
  } catch (err) {
    return {path, ops: [], error: describe(err)};
  }
}

export function keymapHandlers(
  ctx: KeymapDeps,
): Pick<Handlers, 'keymap' | 'openKeymap'> {
  let watcher: FSWatcher | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // Watched from the first time anyone asks, so the keys change as the file is saved. The folder rather than the
  // file: an editor that saves by writing a new file over the old one would leave a watch on the old one behind.
  const watchKeymap = (file: string) => {
    if (watcher || !existsSync(dirname(file))) return;

    try {
      watcher = watch(dirname(file), (_event, name) => {
        if (name && name !== FILE) return;
        clearTimeout(timer);
        timer = setTimeout(() => ctx.events.push('keymapChanged', null), 100);
      });

      watcher.on('error', () => {
        watcher?.close();
        watcher = undefined;
      });

      watcher.unref();
    } catch {
      watcher = undefined;
    }
  };

  return {
    async keymap({starter, types}) {
      // A host that serves others has no user at its keyboard, and runs nobody's file.
      if (ctx.env.cloudOnly) return {path: '', ops: []};
      const file = keymapFile();

      try {
        ensureKeymap(file, starter, types);
      } catch {
        // A home that can't be written to: the keys are the default ones, as with no file.
      }

      watchKeymap(file);

      return readKeymap(file);
    },
    async openKeymap({starter, types}) {
      const desktop = requireDesktop(ctx.env);
      const file = keymapFile();
      ensureKeymap(file, starter, types);
      watchKeymap(file);
      // Nothing on this computer opens a .ts file: show where it is instead, to open with whatever they write in.
      if (await desktop.openPath(file)) desktop.showItemInFolder(file);
    },
  };
}
