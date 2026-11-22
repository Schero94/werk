import {mkdirSync, rmSync} from 'node:fs';
import {join} from 'node:path';

import type {AppContext} from '../app-context';
import {Bots, type StoredBot} from '../bots/bots';
import {moveAutomationsToBots} from '../bots/move-automations';
import {threadOwnSettings} from '../threads/thread-defaults';

/** Where a bot's own files are: its folder, which is all its place has. */
export const botFolder = (dataDir: string, botId: string) =>
  join(dataDir, 'bots', botId);

/**
 * A bot's place: the folders it works in, then its own, each once. The first folder is where commands and relative
 * paths start, so a bot that took over an automation keeps working in that automation's project.
 */
function placeSources(own: string, folders: readonly string[] = []) {
  return [...new Set([...folders, own])].map(path => ({
    kind: 'folder' as const,
    path,
  }));
}

/** Bots, each in a place of its own with one conversation. Started by the caller. */
export function composeBots(ctx: AppContext): Bots {
  const {store, settings, env} = ctx;

  return new Bots({
    dataDir: env.dataDir,
    makePlace: ({id, name, input}) => {
      const folder = botFolder(env.dataDir, id);
      mkdirSync(folder, {recursive: true});
      const project = store.createProject({
        name,
        sources: placeSources(folder, input.folders),
        ...(input.icon && {icon: input.icon}),
      });

      const model = settings.modelFor(null);
      const thread = store.createThread(
        project.id,
        name,
        model?.id,
        undefined,
        'local',
        {
          ...threadOwnSettings(settings, model?.id),
          policy: input.policy,
          mcpServers: input.mcpServers,
        },
      );

      store.updateThread(thread.id, {title: name});
      ctx.broadcastWorkspace();

      return {
        projectId: project.id,
        threadId: thread.id,
        ...(project.icon && {icon: project.icon}),
      };
    },
    syncPlace: bot => {
      const project = store.project(bot.projectId);

      if (project) {
        const own = botFolder(env.dataDir, bot.id);
        const byPath = new Map(
          project.sources.flatMap(s =>
            s.kind === 'folder' ? [[s.path, s.id] as const] : [],
          ),
        );

        store.updateProject(bot.projectId, {
          name: bot.name,
          // The folders it works in, then its own; a folder it already had keeps its id.
          sources: placeSources(own, bot.folders).map(s => {
            const id = byPath.get(s.path);

            return id ? {...s, id} : s;
          }),
          ...(bot.icon && {icon: bot.icon}),
        });
      }

      if (store.thread(bot.threadId)) {
        store.updateThread(bot.threadId, {
          title: bot.name,
          policy: bot.policy,
          mcpServers: bot.mcpServers,
        });

        // Its apps and job are read when the session is built: rebuilt, they apply from its next message.
        ctx.threads.invalidate(bot.threadId);
      }

      ctx.broadcastWorkspace();
    },
    removePlace: (bot: StoredBot) => {
      if (ctx.threads.status(bot.threadId) === 'running')
        ctx.threads.session(bot.threadId).cancel();

      if (store.project(bot.projectId)) {
        for (const threadId of store.deleteProject(bot.projectId))
          ctx.threads.discard(threadId);
      }

      rmSync(botFolder(env.dataDir, bot.id), {recursive: true, force: true});
      ctx.broadcastWorkspace();
    },
    busy: threadId => ctx.threads.status(threadId) !== 'idle',
    send: (threadId, message) => {
      ctx.startTurn(threadId, message);
      if (ctx.attention.markUnread(threadId)) ctx.broadcastWorkspace();
    },
    post: (threadId, message) => {
      ctx.queue.add(threadId, message);
      if (ctx.attention.markUnread(threadId)) ctx.broadcastWorkspace();
    },
    events: threadId => ctx.threads.peekEvents(threadId),
    changed: () => ctx.events.push('botsChanged', null),
  });
}

/** Apps that are on and signed in: one that's off or failing would leave a bot without it. */
export function usableApps(ctx: Pick<AppContext, 'mcp'>): string[] {
  const usable = new Set(['idle', 'starting', 'connected']);

  return ctx.mcp
    .view()
    .servers.filter(s => usable.has(s.state))
    .map(s => s.name);
}

/**
 * Bots took the place of automations: the ones an older Loop saved become bots at the first launch after it, each in the
 * project it worked in, with the same schedule, apps and freedom to act, and its past runs listed as its earlier runs.
 */
export function moveOldAutomations(ctx: AppContext): void {
  const {store, env} = ctx;

  try {
    const made = moveAutomationsToBots({
      dataDir: env.dataDir,
      projectOf: id => {
        const p = store.project(id);

        return (
          p && {
            name: p.name,
            folders: p.sources.flatMap(s =>
              s.kind === 'folder' ? [s.path] : [],
            ),
          }
        );
      },
      enabledApps: () => usableApps(ctx),
      botFolder: id => botFolder(env.dataDir, id),
      saveBot: (input, earlier) => ctx.bots.save(null, input, earlier),
      now: () => Date.now(),
    });

    if (made.length)
      console.info(`[bots] moved ${made.length} automation(s) into bots`);
  } catch (err) {
    console.error("[bots] couldn't move automations into bots:", err);
  }
}
