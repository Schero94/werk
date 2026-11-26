import {type FSWatcher, watch} from 'node:fs';
import {join, resolve} from 'node:path';

import {git} from './git/git';

/** How long changes are gathered before the folders they touched are pushed. */
export const WATCH_DEBOUNCE_MS = 100;

/** Churn nobody browses: git's own files, installed packages, and the Finder's .DS_Store. */
export const isIgnoredChange = (rel: string): boolean =>
  rel
    .split(/[\\/]/)
    .some(s => s === '.git' || s === 'node_modules' || s === '.DS_Store');

/** The folder holding `rel` in tree paths ("folder-name/rest"): `name` itself for something at a folder's top. */
export const parentDir = (name: string, rel: string): string => {
  const parts = rel.split(/[\\/]/).filter(Boolean);

  return [name, ...parts.slice(0, -1)].join('/');
};

/** Gathers folders for `ms` after the first one, then calls `flush` once with each of them a single time. */
export function coalesce(ms: number, flush: (dirs: string[]) => void) {
  const pending = new Set<string>();
  let timer: NodeJS.Timeout | undefined;

  return {
    add(dir: string) {
      pending.add(dir);
      timer ??= setTimeout(() => {
        timer = undefined;
        const dirs = [...pending];
        pending.clear();
        flush(dirs);
      }, ms);
    },
    cancel() {
      clearTimeout(timer);
      timer = undefined;
      pending.clear();
    },
  };
}

/** Calls `fn` `delay` ms after the first call, then at most once every `gap` ms however often it's called. */
export function throttle(delay: number, gap: number, fn: () => void) {
  let timer: NodeJS.Timeout | undefined;
  let last = -Infinity;

  return {
    call() {
      timer ??= setTimeout(
        () => {
          timer = undefined;
          last = Date.now();
          fn();
        },
        Math.max(delay, last + gap - Date.now()),
      );
    },
    cancel() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

/**
 * Watches the folders a file tree shows, one tree at a time, and says which of the tree's folders changed. Needs
 * recursive fs.watch: native on macOS and Windows, and on Linux since Node 20.
 */
export class FileWatch {
  private watchers: FSWatcher[] = [];
  private batch: ReturnType<typeof coalesce> | undefined;

  constructor(
    private readonly onChange: (dirs: string[]) => void,
    /** A watcher failed after it started; the tree should poll instead. */
    private readonly onFailed: () => void,
  ) {}

  /** Replaces any watch with one on `roots`; throws when one can't start (nothing stays watched then). */
  start(roots: {name: string; abs: string}[]): void {
    this.stop();
    const batch = coalesce(WATCH_DEBOUNCE_MS, this.onChange);
    this.batch = batch;

    try {
      for (const {name, abs} of roots)
        this.watchers.push(
          watch(abs, {recursive: true}, (_event, rel) => {
            if (rel && isIgnoredChange(rel)) return;
            batch.add(parentDir(name, rel ?? ''));
          }).on('error', () => {
            this.stop();
            this.onFailed();
          }),
        );
    } catch (err) {
      this.stop();
      throw err;
    }
  }

  stop(): void {
    this.batch?.cancel();
    this.batch = undefined;
    for (const w of this.watchers) w.close();
    this.watchers = [];
  }
}

/** git's files that say what's staged, which branch is out and where branches point; `refs/` holds the rest. */
const GIT_STATE_FILES = new Set(['HEAD', 'index', 'packed-refs', 'config']);

/** How long after a change the checkout is said to have changed, and the least time between two sayings. */
export const CHECKOUT_DELAY_MS = 125;
export const CHECKOUT_GAP_MS = 3000;

/**
 * Watches a checkout for anything that changes what git status says: its files, and git's own record of the index,
 * HEAD and branches, so a `git add` or a commit made in a terminal shows too. Calls `onChange` 125ms after a change,
 * then at most every 3s, so a build's churn asks git rarely.
 * shortcut: one checkout per host, the last `start` wins; count watchers per checkout if two panels ever need one each.
 */
export class CheckoutWatch {
  private readonly changed = throttle(CHECKOUT_DELAY_MS, CHECKOUT_GAP_MS, () =>
    this.onChange(),
  );

  // A working-tree watch that fails stops quietly; the panel's own timer still refreshes.
  private readonly files = new FileWatch(
    () => this.changed.call(),
    () => {},
  );

  private watchers: FSWatcher[] = [];
  /** Bumped by stop, so a start still finding its git folders watches nothing after it. */
  private generation = 0;

  constructor(private readonly onChange: () => void) {}

  /** Replaces any watch with one on `roots`; throws when a folder can't be watched. */
  async start(roots: {name: string; abs: string}[]): Promise<void> {
    this.stop();
    const generation = this.generation;
    this.files.start(roots);
    const repos = (await Promise.all(roots.map(r => gitDirs(r.abs)))).filter(
      r => r !== null,
    );

    if (generation !== this.generation) return;
    for (const dir of new Set(repos.flatMap(r => [r.git, r.common])))
      this.watch(dir, false, name => !name || GIT_STATE_FILES.has(name));
    for (const common of new Set(repos.map(r => r.common)))
      this.watch(join(common, 'refs'), true, () => true);
  }

  stop(): void {
    this.generation++;
    this.files.stop();
    this.changed.cancel();
    for (const w of this.watchers) w.close();
    this.watchers = [];
  }

  private watch(
    dir: string,
    recursive: boolean,
    wanted: (name: string | null) => boolean,
  ): void {
    const w = watch(dir, {recursive}, (_event, name) => {
      if (wanted(name)) this.changed.call();
    });

    // A git folder that goes away, e.g. a removed worktree's, just stops being watched.
    w.on('error', () => w.close());
    this.watchers.push(w);
  }
}

/** Where git keeps a checkout's index and HEAD, and its branches: the same folder except in a linked worktree. Null outside git. */
async function gitDirs(
  cwd: string,
): Promise<{git: string; common: string} | null> {
  try {
    const [dir, common] = (
      await git(cwd, ['rev-parse', '--absolute-git-dir', '--git-common-dir'])
    )
      .trim()
      .split('\n');

    return dir && common ? {git: dir, common: resolve(cwd, common)} : null;
  } catch {
    return null;
  }
}
