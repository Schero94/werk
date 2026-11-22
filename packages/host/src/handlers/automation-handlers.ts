import type {AppContext} from '../app-context';
import {BOTS_FLAG} from '../composition/bots';
import type {Handlers} from '../dispatcher';

type AutomationHandlers = Pick<
  Handlers,
  'listAutomations' | 'saveAutomation' | 'deleteAutomation' | 'runAutomation'
>;

export function automationHandlers(
  ctx: Pick<AppContext, 'automations' | 'settings'>,
): AutomationHandlers {
  return {
    listAutomations: () => ctx.automations.view(),
    saveAutomation: (id, input) => {
      // Bots replace automations: the ones there are keep working until moved, but none are added.
      if (id === null && ctx.settings.flagOn(BOTS_FLAG))
        throw new Error(
          'Automations are now bots. Make a bot with a routine instead.',
        );

      return ctx.automations.save(id, input);
    },
    deleteAutomation: id => ctx.automations.delete(id),
    runAutomation: (id, anyway) => ctx.automations.runNow(id, anyway),
  };
}
