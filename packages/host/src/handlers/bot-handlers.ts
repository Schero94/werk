import {generateBotDraft} from '@n8n-loop/core';
import type {BotInput} from '@n8n-loop/protocol/host-api/bots';

import type {AppContext} from '../app-context';
import {botActivity} from '../bots/bot-activity';
import {smallModel} from '../bots/bot-gate';
import {moveAutomationsToBots} from '../bots/move-automations';
import {botFolder} from '../composition/bots';
import type {Handlers} from '../dispatcher';

type BotHandlers = Pick<
  Handlers,
  | 'listBots'
  | 'saveBot'
  | 'deleteBot'
  | 'runBotRoutine'
  | 'draftBot'
  | 'botActivity'
  | 'moveAutomationsToBots'
>;

export function botHandlers(
  ctx: Pick<
    AppContext,
    | 'bots'
    | 'settings'
    | 'catalog'
    | 'mcp'
    | 'threads'
    | 'automations'
    | 'store'
    | 'env'
  >,
): BotHandlers {
  return {
    listBots: () => ctx.bots.view(),
    saveBot: (id, input) => ctx.bots.save(id, input),
    deleteBot: id => ctx.bots.delete(id),
    runBotRoutine: (botId, routineId) => ctx.bots.runRoutine(botId, routineId),
    draftBot: need => {
      ctx.bots.assertOn();

      return draftBot(ctx, need);
    },
    botActivity: id => {
      const bot = ctx.bots.view().bots.find(b => b.id === id);
      if (!bot) throw new Error('Bot not found.');

      return botActivity(ctx.threads.peekEvents(bot.threadId));
    },
    moveAutomationsToBots: ids => {
      ctx.bots.assertOn();

      const {automations, runs} = ctx.automations.view();

      return moveAutomationsToBots(
        {
          automations,
          runs,
          projectOf: id => {
            const p = ctx.store.project(id);

            return (
              p && {
                name: p.name,
                folders: p.sources.flatMap(s =>
                  s.kind === 'folder' ? [s.path] : [],
                ),
              }
            );
          },
          enabledApps: usableApps(ctx),
          filesDir: id => ctx.automations.filesDir(id),
          botFolder: id => botFolder(ctx.env.dataDir, id),
          automationsFile: ctx.automations.store.file,
          saveBot: (input, earlier) => ctx.bots.save(null, input, earlier),
          deleteAutomation: id => ctx.automations.delete(id),
          now: () => Date.now(),
        },
        ids,
      );
    },
  };
}

/** Apps that are on and signed in: one that's off or failing would leave a bot without it. */
function usableApps(ctx: Pick<AppContext, 'mcp'>): string[] {
  const usable = new Set(['idle', 'starting', 'connected']);

  return ctx.mcp
    .view()
    .servers.filter(s => usable.has(s.state))
    .map(s => s.name);
}

/** A bot proposed from one sentence about the job, by the small model, for the user to look over before saving. */
async function draftBot(
  ctx: Pick<AppContext, 'settings' | 'catalog' | 'mcp'>,
  need: string,
): Promise<BotInput> {
  const small = smallModel(ctx);
  if (!small) throw new Error('Set up a model first.');
  const {model, providerOptions} = small;

  const apps = usableApps(ctx);
  const draft = await generateBotDraft({model, providerOptions, need, apps});

  return {
    name: draft.name,
    job: draft.job,
    mcpServers: draft.apps,
    // A new bot checks with the user before it changes anything; they can loosen it once they trust it.
    policy: 'ask',
    // It reads freely in its apps and checks before changing anything there, until the user trusts it with more.
    access: Object.fromEntries(draft.apps.map(a => [a, 'ask' as const])),
    routines: draft.routines.map(r => ({...r, enabled: true})),
  };
}
