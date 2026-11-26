/** What the Source Control panel's main button does right now, and whether it's enabled. */
export interface MainAction {
  kind:
    | 'stage-all'
    | 'commit'
    | 'publish'
    | 'sync'
    | 'push'
    | 'pull'
    | 'create-pr'
    | 'none';
  label: string;
  disabled: boolean;
}

/**
 * Picks the main button's action from the git state: staging and committing come first, then
 * publishing a branch with no upstream, then syncing with it, then offering a PR once there's nothing left to sync.
 */
export function sourceControlAction(state: {
  hasUnstaged: boolean;
  hasStaged: boolean;
  canCommit: boolean;
  hasUpstream: boolean;
  ahead: number;
  behind: number;
  isDefaultBranch: boolean;
  /** Whether the branch already has a pull request; null when that isn't known yet. */
  hasPr: boolean | null;
}): MainAction {
  if (state.hasStaged)
    return {kind: 'commit', label: 'Commit', disabled: !state.canCommit};
  if (state.hasUnstaged)
    return {kind: 'stage-all', label: 'Stage all', disabled: false};
  if (!state.hasUpstream)
    return {kind: 'publish', label: 'Publish branch', disabled: false};
  if (state.ahead > 0 && state.behind > 0)
    return {kind: 'sync', label: 'Sync', disabled: false};
  if (state.ahead > 0) return {kind: 'push', label: 'Push', disabled: false};
  if (state.behind > 0) return {kind: 'pull', label: 'Pull', disabled: false};
  if (!state.isDefaultBranch && state.hasPr === false)
    return {kind: 'create-pr', label: 'Create PR', disabled: false};

  return {kind: 'none', label: 'Up to date', disabled: true};
}

/** The dropdown's entries beside the main action: whichever of these the git state also allows, in this order. */
export function sourceControlMenuItems(state: {
  hasStaged: boolean;
  canCommit: boolean;
  hasUpstream: boolean;
  main: MainAction['kind'];
}): Array<'commit' | 'commit-push' | 'push' | 'pull' | 'fetch'> {
  const items: Array<'commit' | 'commit-push' | 'push' | 'pull' | 'fetch'> = [];

  if (state.hasStaged && state.canCommit && state.main !== 'commit') {
    items.push('commit');
    if (state.hasUpstream) items.push('commit-push');
  }

  if (state.main !== 'push' && state.hasUpstream) items.push('push');
  if (state.main !== 'pull' && state.hasUpstream) items.push('pull');
  if (state.hasUpstream) items.push('fetch');

  return items;
}
