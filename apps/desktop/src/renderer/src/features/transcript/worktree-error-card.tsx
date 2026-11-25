import type {Worktree} from '@n8n-loop/protocol/host-api/types';
import {GitForkIcon} from 'lucide-react';
import {useId, useState} from 'react';

import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';

import {TranscriptNotice} from './transcript-notice';

const linkClass =
  'cursor-pointer rounded-sm type-caption text-muted-ink underline-offset-4 hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring';

/**
 * A thread whose worktree can't be used, e.g. its folder was deleted outside n8n Loop, with the one way out: remove the
 * worktree, which moves its threads to Local, where they carry on in the project's main checkout.
 */
export function WorktreeErrorCard({
  projectId,
  worktree,
  threads,
}: {
  projectId: string;
  worktree: Worktree;
  /** How many threads work in the worktree, this one included. */
  threads: number;
}) {
  const id = useId();
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const local = worktree.placement === 'cloud' ? 'Cloud' : 'Local';
  const missing = /not found/i.test(worktree.problem ?? '');
  const others = threads - 1;

  const move = () => {
    if (moving) return;
    setMoving(true);
    setError(null);
    void host
      .removeWorktree(projectId, worktree.id, {threads: 'local', force: false})
      .catch((err: unknown) => {
        setError(ipcErrorMessage(err));
        setMoving(false);
      });
  };

  return (
    <TranscriptNotice
      status="error"
      wide
      icon={<GitForkIcon />}
      title={missing ? 'Worktree folder deleted' : 'Worktree unavailable'}
      action={{label: moving ? 'Moving…' : `Move to ${local}`, onClick: move}}
    >
      <div className="flex flex-col gap-2" aria-busy={moving}>
        <p className={error ? 'text-error-ink' : undefined}>
          {error ??
            `${missing ? `The folder of ${worktree.name} was deleted` : `${worktree.name} can’t be used`}, so this thread has nowhere to work. Move ${others > 0 ? `it and ${others} other ${others === 1 ? 'thread' : 'threads'}` : 'it'} to ${local} to carry on in the project’s main checkout.`}
        </p>
        <pre
          id={`${id}-details`}
          hidden={!details}
          className="font-mono type-caption break-words whitespace-pre-wrap text-muted-ink"
        >
          {[
            worktree.problem,
            ...worktree.repos.map(r => r.branch && `Branch ${r.branch}`),
          ]
            .filter(Boolean)
            .join('\n')}
        </pre>
        <button
          type="button"
          aria-expanded={details}
          aria-controls={`${id}-details`}
          onClick={() => setDetails(d => !d)}
          className={`self-start ${linkClass}`}
        >
          {details ? 'Hide details' : 'Show details'}
        </button>
      </div>
    </TranscriptNotice>
  );
}
