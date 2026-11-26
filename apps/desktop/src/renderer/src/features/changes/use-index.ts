import type {Checkout} from '@n8n-loop/protocol/host-api/inputs';
import type {
  StagedChange,
  UnstagedChange,
} from '@n8n-loop/protocol/host-api/types';
import {useEffect, useState} from 'react';

import {host} from '@/lib/host';

import type {FileChange} from './file-changes';
import type {GitActions} from './use-git-state';

/**
 * What's staged in git's index and what isn't yet, across the checkout, loaded again when the thread's files change,
 * after any stage, unstage, commit or discard, when the checkout changes outside the app, and when the window regains focus.
 */
export function useIndex(
  at: Checkout | null,
  changes: FileChange[],
  git: GitActions,
  cloud: boolean,
): {staged: StagedChange[]; working: UnstagedChange[]} {
  const [entry, setEntry] = useState<{
    at: Checkout | null;
    staged: StagedChange[];
    working: UnstagedChange[];
  }>({at, staged: [], working: []});

  const paths = changes.map(c => c.path).join('\n');
  const edits = changes.reduce((n, c) => n + c.hunks.length, 0);

  useEffect(() => {
    if (!at || cloud) return;
    let live = true;

    const load = () => {
      const named = paths ? paths.split('\n') : [];

      Promise.all([
        host.getStagedChanges(at, named),
        host.getUnstagedChanges(at, named),
      ]).then(
        ([staged, working]) => live && setEntry({at, staged, working}),
        () => live && setEntry({at, staged: [], working: []}),
      );
    };

    // Edits during a turn wait for a pause, as the git state does.
    const timer = setTimeout(load, 200);
    // The user may stage in a terminal; pick that up when they come back.
    window.addEventListener('focus', load);

    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener('focus', load);
    };
    // `edits` only triggers a refresh.
  }, [at, cloud, paths, edits, git.version, git.indexVersion]);

  return entry.at === at && !cloud ? entry : NONE;
}

const NONE = {staged: [], working: []};
