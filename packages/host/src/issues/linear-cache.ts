import {createHash} from 'node:crypto';

import type {ProjectLinearView} from '@n8n-loop/protocol/host-api/types';

import type {AppContext} from '../app-context';
import {
  fetchLinearSnapshot,
  linksFromSnapshot,
  planFromSnapshot,
  snapshotComplete,
  type LinearSnapshot,
} from './issue-service';

const TTL = 5 * 60_000;
const cacheFile = (projectId: string, groupId: string) =>
  'linear-cache/' + hash([projectId, groupId]) + '.json';

const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

interface Entry {
  key: string;
  at: number;
  snapshot: LinearSnapshot;
  unavailable?: boolean;
}
type Context = Pick<
  AppContext,
  'storage' | 'events' | 'store' | 'mcpService' | 'todos'
>;
type Mode = 'refresh' | 'cached';

/** One host/account-local entry per group. Cache remote facts only: worktrees and threads change independently. */
export function createLinearCache(
  ctx: Context,
  load = fetchLinearSnapshot,
  now = Date.now,
): LinearCache {
  const running = new Map<string, Promise<ProjectLinearView>>();
  const recent = new Map<string, Entry>();

  const documents = ctx.storage.documents;

  function identity(projectId: string, groupId: string) {
    const project = ctx.store.project(projectId);
    const group = project?.groups?.find(g => g.id === groupId);
    if (!project || (!group && groupId !== 'default'))
      throw new Error('Project not found.');
    const server = ctx.todos?.linearServer() ?? 'linear';
    const account = ctx.mcpService?.cacheAccount(server);

    return {
      key: hash([
        1,
        projectId,
        groupId,
        server,
        account,
        group?.issueIds,
        group?.linearProjectIds,
      ]),
      account,
      server,
      linked: Boolean(group?.issueIds.length || group?.linearProjectIds.length),
    };
  }

  async function read(
    projectId: string,
    groupId: string,
    mode?: Mode,
  ): Promise<ProjectLinearView> {
    const {key, account, server, linked} = identity(projectId, groupId);
    const file = cacheFile(projectId, groupId);

    const project = (
      entry: Entry,
      warning?: string,
      refreshing = false,
    ): ProjectLinearView => {
      if (identity(projectId, groupId).key !== key)
        throw new Error(
          'Linear links or account changed. Refresh the project.',
        );
      const plan = planFromSnapshot(ctx, projectId, groupId, entry.snapshot);

      return {
        plan,
        links: linksFromSnapshot(entry.snapshot),
        fetchedAt: entry.at,
        warning,
        refreshing,
      };
    };

    if (!account || !linked) {
      const snapshot = await load(ctx, projectId, groupId);

      return project({key, at: now(), snapshot}, snapshot.warnings[0]);
    }

    let saved = recent.get(file);

    if (!saved) {
      try {
        const raw = await documents.read(file);

        if (raw) {
          const parsed: Entry = JSON.parse(raw);

          if (
            parsed.key === key &&
            Number.isFinite(parsed.at) &&
            snapshotComplete(parsed.snapshot)
          ) {
            project(parsed);
            saved = parsed;
            recent.set(file, parsed);
          }
        }
      } catch {
        /* Invalid or inaccessible cache: use live data. */
      }
    }

    if (saved?.key !== key) saved = undefined;
    const offline = ctx.mcpService?.server(server)?.state !== 'connected';

    const unavailable = 'Linear is unavailable. Showing saved tickets.';

    if (saved && mode !== 'refresh') {
      const age = now() - saved.at;
      if (mode === 'cached' || (age >= 0 && age < TTL))
        return project(
          saved,
          saved.unavailable || offline ? unavailable : undefined,
          running.has(key),
        );
    }

    const previous = saved;

    async function refresh(): Promise<ProjectLinearView> {
      try {
        const snapshot = await load(ctx, projectId, groupId);
        const next = {key, at: now(), snapshot};

        if (!snapshotComplete(snapshot)) {
          if (previous) throw new Error('Linear returned incomplete data.');

          return project(
            next,
            snapshot.warnings[0] ??
              'Some ticket details could not be verified.',
          );
        }

        const view = project(next);
        recent.set(file, next);

        try {
          await documents.write(file, JSON.stringify(next));
        } catch {
          view.warning = 'Could not save tickets for the next session.';
        }

        return view;
      } catch (err) {
        if (!previous) throw err;
        const fallback = project(previous, unavailable);

        if (!previous.unavailable) {
          previous.unavailable = true;
          await documents.write(file, JSON.stringify(previous)).catch(() => {});
        }

        return fallback;
      }
    }

    let request = running.get(key);

    if (!request) {
      request = refresh().finally(() => running.delete(key));
      running.set(key, request);

      if (previous) {
        void request
          .then(() =>
            ctx.events.push('projectLinearChanged', {projectId, groupId}),
          )
          .catch(() => {});
      }
    }

    if (previous && !mode)
      return project(previous, 'Refreshing saved tickets…', true);

    return request;
  }

  return Object.assign(read, {forget: (file: string) => recent.delete(file)});
}

interface LinearCache {
  (projectId: string, groupId: string, mode?: Mode): Promise<ProjectLinearView>;
  forget(file: string): boolean;
}

export async function forgetLinearGroup(
  ctx: AppContext,
  projectId: string,
  groupId: string,
): Promise<void> {
  const file = cacheFile(projectId, groupId);
  caches.get(ctx)?.forget(file);
  if (await ctx.storage.documents.version(file))
    await ctx.storage.documents.write(file, 'null');
}

const caches = new WeakMap<AppContext, ReturnType<typeof createLinearCache>>();

export function projectLinear(
  ctx: AppContext,
  projectId: string,
  groupId: string,
  mode?: Mode,
): Promise<ProjectLinearView> {
  let cache = caches.get(ctx);

  if (!cache) {
    cache = createLinearCache(ctx);
    caches.set(ctx, cache);
  }

  return cache(projectId, groupId, mode);
}

/** Loop just moved a ticket: reread every linked group of the project so no page shows the old status. */
export async function refreshLinearAfterProgress(
  ctx: AppContext,
  projectId: string,
): Promise<void> {
  for (const group of ctx.store.project(projectId)?.groups ?? []) {
    if (!group.issueIds.length && !group.linearProjectIds.length) continue;
    await projectLinear(ctx, projectId, group.id, 'refresh').catch(() => {});
    ctx.events.push('projectLinearChanged', {projectId, groupId: group.id});
  }
}
