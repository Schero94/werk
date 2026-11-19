import {type FSWatcher, watch} from 'node:fs';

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
