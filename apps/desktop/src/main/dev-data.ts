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

/**
 * Dev-only data folders, so `pnpm desktop` can start from factory settings and go back to an earlier
 * state without touching the data it shares with the stable app. Each folder under the profiles folder
 * is a complete userData folder; `active.json` names the one in use, or null for the shared one.
 */
export class DevData {
  /** Whether this is the dev server instance; everything here is a no-op otherwise. */
  static readonly enabled = Boolean(process.env.ELECTRON_RENDERER_URL);

  /** The userData folder the app started with, before any switch. */
  private readonly shared = app.getPath('userData');
  private readonly root = `${this.shared} Dev Profiles`;
  private readonly pointer = join(this.root, 'active.json');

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

  /** Points userData at the active profile, or back at the shared folder. Call before the stores are made. */
  apply(): void {
    const id = this.active;
    app.setPath('userData', id ? this.dir(id) : this.shared);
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
      sharedPath: this.shared,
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

  /** Selects a profile, or the shared folder with null. */
  select(id: string | null): void {
    if (id !== null && !existsSync(this.dir(id)))
      throw new Error('That database no longer exists.');
    mkdirSync(this.root, {recursive: true});
    writeFileSync(this.pointer, JSON.stringify({id}));
  }

  remove(id: string): void {
    if (id === this.active)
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
