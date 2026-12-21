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
import {Worker} from 'node:worker_threads';

import {loopHome} from '@n8n-werk/mcp';
import type {KeymapOp, UserKeymap} from '@n8n-werk/protocol/host-api/ipc';

import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';
import {requireDesktop} from '../env';

type KeymapDeps = Pick<AppContext, 'env' | 'events'>;

const FILE = 'keymap.ts';
/** What the editor reads the file's `map`, `unmap` and command names from. */
const TYPES_FILE = 'keymap.d.ts';
/** The types file's first line: one that starts otherwise was written by someone else, and is theirs to keep. */
const TYPES_HEADER =
  '// Written by n8n Loop, and again whenever its commands change. Changes made here are lost.';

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

/** An error's message with the file's line, which a script's errors carry in different places. */
function describe(err: unknown): string {
  // An error thrown inside the script is its context's Error, not this one's: read it by shape.
  const {message, stack} = (err ?? {}) as {message?: unknown; stack?: unknown};
  const text = typeof message === 'string' ? message : String(err);
  const trace = typeof stack === 'string' ? stack : '';
  const line = /keymap\.ts:(\d+)/.exec(trace) ?? /^:(\d+)/.exec(trace);

  return line ? `${text} (line ${line[1]})` : text;
}

/** The context's own way to give back the calls, fixed so the file can't put another in its place. */
const READ = '__keymapOps';

/**
 * What a keymap file has to call, made inside its own context and returning how to read back what it was asked. A
 * function of the host's would hand the file the host's `Function`, and with it `process`; these hand it only its
 * own context's. What's read back is a string, so nothing of the context's comes out either, and it's read under the
 * same time limit: the file can change how its calls turn into that string.
 */
const RUNTIME = `(() => {
  'use strict';
  const ops = [];
  const stringify = JSON.stringify;
  const keysOf = value => typeof value === 'string' ? value.trim().replace(/\\s+/g, ' ') : '';
  const add = op => {
    if (ops.length >= ${MAX_OPS}) throw new RangeError('More than ${MAX_OPS} map and unmap calls');
    ops.push(op);
  };
  globalThis.map = function map(keys, command) {
    if (!keysOf(keys) || !keysOf(command))
      throw new TypeError("map(keys, command) takes two strings, like map('Space p', 'palette.open')");
    add({op: 'map', keys: keysOf(keys), command: keysOf(command)});
  };
  globalThis.unmap = function unmap(keys, command) {
    if (!keysOf(keys) || (command !== undefined && !keysOf(command)))
      throw new TypeError("unmap(keys, command?) takes strings, like unmap('H')");
    add(command === undefined ? {op: 'unmap', keys: keysOf(keys)} : {op: 'unmap', keys: keysOf(keys), command: keysOf(command)});
  };
  globalThis.platform = ${JSON.stringify(process.platform)};
  Object.defineProperty(globalThis, '${READ}', {value: () => stringify(ops)});
})()`;

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 200;

/** The calls read back from a run, checked again here: the file could have changed what reads them. */
function opsFrom(json: unknown): KeymapOp[] {
  const list: unknown = typeof json === 'string' ? JSON.parse(json) : null;
  if (!Array.isArray(list) || list.length > MAX_OPS)
    throw new TypeError('The keymap gave back something other than its calls');

  return list.map((item: unknown) => {
    const {op, keys, command} = (item ?? {}) as Record<string, unknown>;
    if (op === 'map' && isText(keys) && isText(command))
      return {op, keys, command};
    if (op === 'unmap' && isText(keys) && command === undefined)
      return {op, keys};
    if (op === 'unmap' && isText(keys) && isText(command))
      return {op, keys, command};

    throw new TypeError('The keymap gave back something other than its calls');
  });
}

/** How long a run may take, its thread's start included, before the thread is stopped. */
const RUN_LIMIT_MS = 2000;

/**
 * The thread a keymap runs in. A file that loops (in a promise too, where `vm`'s own time limit doesn't reach) holds
 * up only this thread, which is stopped, and never the host that runs every thread of the user's. Its answer is the
 * calls as a string, or the error as two strings: nothing of the file's own objects leaves its context.
 */
const THREAD = `
const {parentPort, workerData} = require('node:worker_threads');
const {createContext, Script} = require('node:vm');
const context = createContext(Object.create(null));
const run = (code, filename) => new Script(code, {filename}).runInContext(context, {timeout: ${RUN_MS}});
try {
  run(${JSON.stringify(RUNTIME)}, 'keymap-runtime');
  run(workerData.source, ${JSON.stringify(FILE)});
  parentPort.postMessage({json: String(run('${READ}()', 'keymap-read'))});
} catch (err) {
  let message = '', stack = '';
  try { message = String(err && err.message); stack = String(err && err.stack); } catch {}
  parentPort.postMessage({error: {message, stack}});
}
`;

type Run = Pick<UserKeymap, 'ops' | 'error'>;

/**
 * Runs a keymap file and returns what it asked for, in order. The file is TypeScript with its types taken off, run as
 * a script in a context of its own, with `map`, `unmap` and `platform` and nothing of Node's or the host's: enough
 * to keep a keymap from reaching for the disk by accident, not a wall against a file that means harm, which `node:vm`
 * isn't. It's the user's own, like a shell profile. It runs in a thread of its own, with a little memory and a time
 * limit, so no file, however it loops, holds up the host.
 */
export function runKeymap(source: string): Promise<Run> {
  let code: string;

  try {
    code = stripTypeScriptTypes(source, {mode: 'strip'});
  } catch (err) {
    return Promise.resolve({ops: [], error: describe(err)});
  }

  return new Promise<Run>(resolve => {
    const thread = new Worker(THREAD, {
      eval: true,
      workerData: {source: code},
      resourceLimits: {maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8},
    });

    let timer: ReturnType<typeof setTimeout> | undefined;

    // A file that stops halfway changes no keys, so half a keymap is never the one in use.
    const finish = (run: Run) => {
      if (!timer) return;
      clearTimeout(timer);
      timer = undefined;
      void thread.terminate();
      resolve(run);
    };

    timer = setTimeout(
      () =>
        finish({
          ops: [],
          error: `It took longer than ${RUN_LIMIT_MS / 1000} s`,
        }),
      RUN_LIMIT_MS,
    );

    thread.once('message', (answer: {json?: unknown; error?: unknown}) => {
      try {
        finish(
          answer.error
            ? {ops: [], error: describe(answer.error)}
            : {ops: opsFrom(answer.json)},
        );
      } catch (err) {
        finish({ops: [], error: describe(err)});
      }
    });

    // Out of memory, or the thread failed to start.
    thread.once('error', err => finish({ops: [], error: describe(err)}));
    thread.once('exit', () =>
      finish({ops: [], error: 'It stopped before it ended'}),
    );
  });
}

/**
 * Puts the user's file where it's looked for when there's none, so there's always one to edit, and its types beside
 * it. The types are written again whenever they differ: the commands they name are this version of the app's. A
 * keymap that's there is the user's, and never written over; so are types the app didn't write.
 */
function ensureKeymap(file: string, starter: string, types: string): void {
  const typesFile = join(dirname(file), TYPES_FILE);
  mkdirSync(dirname(file), {recursive: true});
  if (!existsSync(file)) writeFileSync(file, starter);

  const ours = `${TYPES_HEADER}\n\n${types}`;
  const there = existsSync(typesFile) ? readFileSync(typesFile, 'utf8') : null;
  if (there === null || (there !== ours && there.startsWith(TYPES_HEADER)))
    writeFileSync(typesFile, ours);
}

/** The user's keymap as it is on disk now; no keys when there's no file. */
export async function readKeymap(
  path: string = keymapFile(),
): Promise<UserKeymap> {
  if (!existsSync(path)) return {path, ops: []};

  try {
    if (statSync(path).size > MAX_BYTES)
      return {path, ops: [], error: `${FILE} is over ${MAX_BYTES / 1024} KB`};

    return {path, ...(await runKeymap(readFileSync(path, 'utf8')))};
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
