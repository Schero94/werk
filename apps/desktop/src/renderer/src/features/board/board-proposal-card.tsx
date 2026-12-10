import type {AppProposal} from '@n8n-loop/protocol';
import {Columns3Icon} from 'lucide-react';
import {useState} from 'react';

import {
  ProposalActions,
  ProposalBody,
  type ProposalCardProps,
  ProposalFrame,
  ProposalHeader,
} from '@/components/proposal-card';
import {Button} from '@/components/ui/button';
import {cn} from '@/lib/utils';

type BoardProposal = Extract<AppProposal, {domain: 'board'}>;

function proposalTitle(
  proposal: BoardProposal,
  tense: 'pending' | 'approved' | 'rejected',
): string {
  if (tense === 'pending') {
    if (proposal.action === 'send') {
      return `Send "${proposal.title}" to board${proposal.stage ? ` (${proposal.stage})` : ''}`;
    }

    if (proposal.action === 'send_back') {
      return `Send "${proposal.title}" back to ${proposal.stage ?? 'earlier stage'}`;
    }

    if (proposal.action === 'remove') {
      return `Remove "${proposal.title}" from board`;
    }

    return `Move "${proposal.title}" to ${proposal.stage ?? 'next stage'}`;
  }

  if (tense === 'rejected') {
    if (proposal.action === 'send') {
      return `Declined sending "${proposal.title}" to board`;
    }

    if (proposal.action === 'send_back') {
      return `Declined sending "${proposal.title}" back`;
    }

    if (proposal.action === 'remove') {
      return `Kept "${proposal.title}" on board`;
    }

    return `Declined moving "${proposal.title}" to ${proposal.stage ?? 'next stage'}`;
  }

  if (proposal.action === 'send') {
    return `Sent "${proposal.title}" to board${proposal.stage ? ` (${proposal.stage})` : ''}`;
  }

  if (proposal.action === 'send_back') {
    return `Sent "${proposal.title}" back to ${proposal.stage ?? 'earlier stage'}`;
  }

  if (proposal.action === 'remove') {
    return `Removed "${proposal.title}" from board`;
  }

  return `Moved "${proposal.title}" to ${proposal.stage ?? 'next stage'}`;
}

export function BoardProposalCard({
  proposal,
  status,
  result,
  onAnswer,
}: ProposalCardProps<BoardProposal>) {
  const [answering, setAnswering] = useState(false);
  const failed = status === 'approved' && result?.status === 'error';

  async function answer(approved: boolean) {
    if (answering) return;
    setAnswering(true);

    try {
      await onAnswer(approved);
    } finally {
      setAnswering(false);
    }
  }

  if (status === 'pending') {
    return (
      <ProposalFrame>
        <ProposalBody>
          <ProposalHeader
            icon={<Columns3Icon size={14} />}
            eyebrow="Board"
            title={proposalTitle(proposal, 'pending')}
          />
          {proposal.reason && (
            <p className="type-caption text-muted-ink">{proposal.reason}</p>
          )}
        </ProposalBody>
        <ProposalActions>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={answering}
            onClick={() => void answer(false)}
          >
            Decline
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={answering}
            onClick={() => void answer(true)}
          >
            Approve
          </Button>
        </ProposalActions>
      </ProposalFrame>
    );
  }

  const heading = proposalTitle(
    proposal,
    status === 'rejected' ? 'rejected' : 'approved',
  );

  return (
    <div
      className={cn(
        'overflow-hidden rounded-[14px] border border-hairline bg-surface-card px-3.5 py-2.5 type-small text-ink',
        status === 'rejected' && 'opacity-65',
      )}
    >
      <div className="flex items-center gap-2">
        <Columns3Icon size={14} className="shrink-0 text-muted-ink" />
        <span className="truncate font-medium">{heading}</span>
      </div>
      {proposal.reason && (
        <p className="mt-1 pl-5.5 type-caption text-muted-ink">
          {proposal.reason}
        </p>
      )}
      {failed && result?.summary && (
        <p className="mt-1 pl-5.5 type-caption text-danger">{result.summary}</p>
      )}
    </div>
  );
}
