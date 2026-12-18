import {type ReactNode, useState, useEffect} from 'react';

import {Button} from '@/components/ui/button';
import {
  Dialog,
  DialogHeader,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {viewState} from '@/lib/view-state';

import {forgetGroup} from './state';

type Impact = Awaited<ReturnType<typeof host.workspaceGroupImpact>>;

function count(n: number, word: string, plural = word + 's') {
  return n + ' ' + (n === 1 ? word : plural);
}

export function DeleteProject({
  projectId,
  groupId,
  onClose,
}: {
  projectId: string;
  groupId: string;
  onClose: () => void;
}): ReactNode {
  const [impact, setImpact] = useState<Impact>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void host
      .workspaceGroupImpact(projectId, groupId)
      .then(result => {
        if (active) setImpact(result);
      })
      .catch(err => {
        if (active) setError(ipcErrorMessage(err));
      });

    return () => {
      active = false;
    };
  }, [projectId, groupId]);

  async function remove() {
    if (!impact || busy || error) return;
    setBusy(true);

    try {
      await host.deleteWorkspaceGroup(projectId, groupId, impact.revision);
      forgetGroup(projectId, groupId);
      viewState.set('linear.' + projectId + '.' + groupId, undefined);
      onClose();
    } catch (err) {
      setError(ipcErrorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={next => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">
            {impact ? 'Delete ' + impact.name + '?' : 'Delete project'}
          </DialogTitle>
          <DialogDescription>This action cannot be undone.</DialogDescription>
        </DialogHeader>
        {impact && (
          <div className="space-y-3 text-sm">
            <p>
              <strong>
                {count(impact.worktrees, 'worktree')} and{' '}
                {count(impact.threads, 'thread')}
              </strong>{' '}
              will move to the Default project.
            </p>
            <p>
              Loop will remove {count(impact.links, 'Linear link')},{' '}
              {count(impact.memories, 'project memory', 'project memories')}
              {impact.proposals > 0 &&
                ', ' + count(impact.proposals, 'pending memory suggestion')}
              , and all project notes.
            </p>
            <p className="text-muted-ink">
              Git branches, files, conversation history, and data in Linear will
              not change.
            </p>
          </div>
        )}
        {!impact && !error && <output>Checking project contents…</output>}
        {error && (
          <p className="text-danger" role="alert">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={!impact || !!error || busy}
            onClick={() => void remove()}
          >
            {busy ? 'Deleting…' : 'Delete project'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
