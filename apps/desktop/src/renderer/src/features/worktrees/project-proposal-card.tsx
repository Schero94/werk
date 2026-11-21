import type {AppProposal} from '@n8n-loop/protocol';
import {type KeyboardEvent, useEffect, useRef, useState} from 'react';

import {AlertIcon, CheckIcon, SpinnerIcon, XIcon} from '@/components/icons';
import {
  Kbd,
  type ProposalCardProps,
  ProposalNote,
} from '@/components/proposal-card';
import {cn} from '@/lib/utils';

type ProjectProposal = Extract<AppProposal, {domain: 'project'}>;

/** The row the keyboard is on, or the pointer is over; the same tint the question card uses. */
const CURSOR = 'bg-[color-mix(in_srgb,var(--color-ink)_5%,transparent)]';

/**
 * The thread worked in another of the user's projects, and the agent offers to move it there. Asked once a thread,
 * drawn like the worktree card: the ask, a quiet line on which folders, then move or stay. Staying changes nothing.
 */
export function ProjectProposalCard({
  proposal,
  status,
  result,
  onAnswer,
}: ProposalCardProps<ProjectProposal>) {
  const [busy, setBusy] = useState(false);
  const [cursor, setCursor] = useState(0);
  const card = useRef<HTMLDivElement>(null);
  const pending = status === 'pending';
  useEffect(() => {
    if (pending) card.current?.focus({preventScroll: true});
  }, [pending]);

  if (status === 'rejected')
    return (
      <ProposalNote icon={<XIcon size={12} />}>
        Stayed in {proposal.from}
      </ProposalNote>
    );

  if (status === 'approved') {
    if (result?.status === 'error')
      return (
        <ProposalNote icon={<AlertIcon size={12} />}>
          Couldn't move: {result.summary}
        </ProposalNote>
      );

    return (
      <ProposalNote
        icon={
          result?.status === 'running' ? (
            <SpinnerIcon size={12} />
          ) : (
            <CheckIcon size={12} />
          )
        }
      >
        {result?.status === 'running'
          ? `Moving to ${proposal.to}…`
          : `Working in ${proposal.to}. Its rules and memory apply from your next message`}
      </ProposalNote>
    );
  }

  const choices = [
    {label: `Move to ${proposal.to}`, approved: true},
    {label: `Stay in ${proposal.from}`, approved: false},
  ];

  const at = Math.min(cursor, choices.length - 1);

  const pick = async (approved: boolean) => {
    if (busy) return;
    setBusy(true);
    await onAnswer(approved).catch(() => setBusy(false));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (busy) return;
    if (e.key === 'ArrowDown') setCursor(Math.min(choices.length - 1, at + 1));
    else if (e.key === 'ArrowUp') setCursor(Math.max(0, at - 1));
    else if (e.key === 'Enter') void pick(choices[at]!.approved);
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={card}
      role="presentation"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="flex flex-col overflow-hidden rounded-(--radius-card) border border-hairline bg-surface shadow-(--shadow-md) outline-none"
    >
      <div className="flex flex-col gap-0.5 px-4 pt-3.5 pb-1">
        <h3 className="type-body text-pretty text-ink">
          Move this thread to {proposal.to}?
        </h3>
        <p
          className="min-w-0 truncate type-small text-muted-soft"
          title={proposal.folders.join('\n')}
        >
          In{' '}
          <span className="font-mono text-muted-ink">
            {proposal.folders.join(', ')}
          </span>
        </p>
        {proposal.reason && (
          <p className="type-small text-pretty text-muted-soft">
            {proposal.reason}
          </p>
        )}
      </div>

      <div className="flex flex-col p-1.5">
        {choices.map((c, n) => (
          <button
            key={c.label}
            type="button"
            disabled={busy}
            onMouseMove={() => setCursor(n)}
            onClick={() => void pick(c.approved)}
            className={cn(
              'flex min-h-8 min-w-0 items-center gap-2.5 rounded-(--radius-control) px-2.5 py-1.5 text-left type-small outline-none',
              n === at && CURSOR,
            )}
          >
            <span
              aria-hidden
              className="size-3.5 shrink-0 rounded-full border border-muted-soft/60"
            />
            <span className="min-w-0 shrink-0 truncate text-ink">
              {c.label}
            </span>
            <span className="ml-auto min-w-0 truncate text-muted-soft">
              {busy && n === at && <SpinnerIcon size={12} />}
            </span>
          </button>
        ))}
      </div>

      <div className="flex h-10 items-center gap-3 border-t border-hairline-soft bg-surface-soft px-4 type-caption text-muted-soft">
        <span className="flex items-center gap-1">
          <Kbd>↑↓</Kbd> Move
        </span>
        <span className="flex items-center gap-1">
          <Kbd>↵</Kbd> Pick
        </span>
        <span className="ml-auto">Asked once in this thread</span>
      </div>
    </div>
  );
}
