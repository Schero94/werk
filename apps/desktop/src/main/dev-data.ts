import {execFileSync} from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {join} from 'node:path';

import type {DevDataState} from '@n8n-loop/protocol/host-api/types';
import {app} from 'electron';

/** Another copy of the app holds the data folder a switch asked for. */
export class DataInUseError extends Error {
  constructor() {
    super('Another copy of the app has that data open.');
  }
}

/**
 * Whether a packaged copy of the app is running. Matched on its helper processes, named after the product; the dev
 * build's are "Electron Helper". (macOS's pgrep doesn't list the app's own main process.)
 */
export function stableAppRunning(product = 'n8n Loop'): boolean {
  if (process.platform === 'win32') return false;

  try {
    execFileSync('pgrep', ['-f', `${product} Helper`], {stdio: 'ignore'});

    return true;
  } catch {
    // pgrep exits 1 when nothing matches.
    return false;
  }
}

/**
 * Dev-only data folders. The dev build has a data folder of its own, so it never touches the stable app's threads,
 * worktrees or settings by itself; it can also start from factory settings and go back to a saved state. Each folder
 * under the profiles folder is a complete userData folder; `active.json` names the one in use, or null for dev's own.
 *
 * The stable app's folder is used only after a manual takeover from the DEV menu, which lasts until dev quits or
 * switches away, and works only while the stable app is closed (one copy of the app per data folder). It's never
 * remembered, so a launch always starts on dev's own data.
 */
export class DevData {
  /** Whether this is the dev server instance; everything here is a no-op otherwise. */
  static readonly enabled = Boolean(process.env.ELECTRON_RENDERER_URL);

  /** The userData folder the app started with: the stable app's. */
  private readonly stable = app.getPath('userData');
  private readonly root = `${this.stable} Dev Profiles`;
  private readonly pointer = join(this.root, 'active.json');
  /** Dev's own data folder. */
  private readonly own: string;
  /** Whether this session took over the stable app's folder. */
  private onStable = false;

  constructor(own: string) {
    this.own = own;
  }

  /** The profile picked last time, if its folder still exists. */
  get active(): string | null {
    try {
      const id = (
        JSON.parse(readFileSync(this.pointer, 'utf8')) as {id?: unknown}
      ).id;

      return typeof id === 'string' && existsSync(this.dir(id)) ? id : null;
    } catch {
      return null;
    }
  }

  /** The folder `apply` would point userData at. */
  target(): string {
    if (this.onStable) return this.stable;
    const id = this.active;

    return id ? this.dir(id) : this.own;
  }

  /** Points userData at the folder in use. Call before the stores are made. */
  apply(): void {
    app.setPath('userData', this.target());
  }

  /**
   * Takes over the stable app's folder for this session (true), or gives it back (false). Refused while an installed
   * copy of the app runs: versions from before the data folder's lock write none, so the lock alone can't tell.
   */
  useStable(on: boolean): void {
    if (on && stableAppRunning()) throw new DataInUseError();
    this.onStable = on;
  }

  state(): DevDataState {
    const profiles = existsSync(this.root)
      ? readdirSync(this.root, {withFileTypes: true})
          .filter(e => e.isDirectory())
          .map(e => {
            const meta = this.meta(e.name);

            return {
              id: e.name,
              name: meta.name,
              createdAt: meta.createdAt,
              threads: this.countThreads(e.name),
            };
          })
          .sort((a, b) => b.createdAt - a.createdAt)
      : [];

    return {
      active: this.active,
      onStable: this.onStable,
      stablePath: this.stable,
      path: app.getPath('userData'),
      profiles,
    };
  }

  /** Makes an empty profile and selects it. */
  createFresh(): string {
    const createdAt = Date.now();
    const id = `fresh-${new Date(createdAt).toISOString().replace(/[:.]/g, '-')}`;
    mkdirSync(this.dir(id), {recursive: true});
    const name = `Fresh · ${new Date(createdAt).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'})}`;
    writeFileSync(
      join(this.dir(id), 'dev-profile.json'),
      JSON.stringify({name, createdAt}),
    );

    this.select(id);

    return id;
  }

  /** Selects a profile, or dev's own folder with null, and gives the stable app's folder back. */
  select(id: string | null): void {
    this.onStable = false;
    if (id !== null && !existsSync(this.dir(id)))
      throw new Error('That database no longer exists.');
    mkdirSync(this.root, {recursive: true});
    writeFileSync(this.pointer, JSON.stringify({id}));
  }

  remove(id: string): void {
    if (id === this.active && !this.onStable)
      throw new Error('Switch to another database before deleting this one.');
    rmSync(this.dir(id), {recursive: true, force: true});
  }

  private dir(id: string): string {
    if (!/^[\w.-]+$/.test(id)) throw new Error('Invalid database id.');

    return join(this.root, id);
  }

  private meta(id: string): {name: string; createdAt: number} {
    try {
      const m = JSON.parse(
        readFileSync(join(this.dir(id), 'dev-profile.json'), 'utf8'),
      ) as {
        name?: string;
        createdAt?: number;
      };

      return {name: m.name ?? id, createdAt: m.createdAt ?? 0};
    } catch {
      return {name: id, createdAt: 0};
    }
  }

  private countThreads(id: string): number {
    try {
      return readdirSync(join(this.dir(id), 'threads')).length;
    } catch {
      return 0;
    }
  }
}
