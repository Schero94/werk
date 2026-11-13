import type {Handlers} from '@n8n-loop/host';

import type {AppFind} from '../find';

type FindHandlers = Pick<
  Handlers,
  'findOpen' | 'findQuery' | 'findStep' | 'findClose' | 'findRefresh'
>;

/** Find in page: only on the computer showing the window. */
export function findHandlers(find: AppFind): FindHandlers {
  return {
    findOpen: (target, seed) => find.show(target, seed),
    findQuery: (query, matchCase) => find.search(query, matchCase),
    findStep: forward => find.step(forward),
    findClose: () => find.close(),
    findRefresh: () => find.refresh(),
  };
}
