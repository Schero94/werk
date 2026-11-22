import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';
import {ViewState} from '../view-state';

/** The view state every window and device of the account shares; a change goes out to all of them. */
export function viewStateHandlers(
  ctx: Pick<AppContext, 'storage' | 'events'>,
): Pick<Handlers, 'getViewState' | 'setViewState'> {
  const state = new ViewState(ctx.storage.documents, (key, value) =>
    ctx.events.push('viewStateChanged', {key, value}),
  );

  return {
    getViewState: () => state.all(),
    setViewState(key, value) {
      state.set(key, value);
    },
  };
}
