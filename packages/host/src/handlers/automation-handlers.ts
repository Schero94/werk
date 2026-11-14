import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';

type AutomationHandlers = Pick<
  Handlers,
  'listAutomations' | 'saveAutomation' | 'deleteAutomation' | 'runAutomation'
>;

export function automationHandlers(ctx: AppContext): AutomationHandlers {
  return {
    listAutomations: () => ctx.automations.view(),
    saveAutomation: (id, input) => ctx.automations.save(id, input),
    deleteAutomation: id => ctx.automations.delete(id),
    runAutomation: (id, anyway) => ctx.automations.runNow(id, anyway),
  };
}
