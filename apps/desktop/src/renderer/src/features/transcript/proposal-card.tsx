import type {AppDomain, AppProposal} from '@rokura/protocol';
import type {ComponentType} from 'react';

import type {ProposalCardProps} from '@/components/proposal-card';
import {McpProposalCard} from '@/features/mcp';
import {MemoryProposalCard} from '@/features/memory/memory-proposal-card';
import {SettingsProposalCard} from '@/features/settings';

import type {ApprovalItem, ToolItem} from './group-items';
import type {Answer} from './transcript-reducer';

/** The card for each domain's proposals. */
const CARDS: {
  [D in AppDomain]: ComponentType<
    ProposalCardProps<Extract<AppProposal, {domain: D}>>
  >;
} = {
  mcp: McpProposalCard,
  settings: SettingsProposalCard,
  memory: MemoryProposalCard,
};

/** A change to Rokura the agent proposed, drawn by its domain's card; it stays in place, live, once answered. */
export function ProposalCard({
  item,
  call,
  onAnswer,
}: {
  item: ApprovalItem;
  call?: ToolItem;
  onAnswer: Answer;
}) {
  if (item.action.kind !== 'app') return null;
  const {proposal} = item.action;
  const Card = CARDS[proposal.domain] as ComponentType<ProposalCardProps>;

  return (
    <Card
      proposal={proposal}
      status={item.status}
      result={call && {status: call.status, summary: call.summary}}
      onAnswer={(approved, revised) =>
        onAnswer(
          item.id,
          approved,
          undefined,
          revised && {kind: 'app', proposal: revised},
        )
      }
    />
  );
}
