import type {Grouped} from './group-items';

/** The threads a conversation started, by id, wherever their card sits (a bot's folded work included). */
export function startedThreadIds(grouped: readonly Grouped[]): string[] {
  const ids = new Set<string>();

  const walk = (gs: readonly Grouped[]) => {
    for (const g of gs) {
      if (g.kind === 'worked') walk(g.items);
      else if (g.kind === 'threads')
        for (const {approval} of g.items)
          if (
            approval.action.kind === 'app' &&
            approval.action.proposal.domain === 'thread'
          )
            ids.add(approval.action.proposal.threadId);
    }
  };

  walk(grouped);

  return [...ids];
}
