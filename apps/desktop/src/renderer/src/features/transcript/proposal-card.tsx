import {
  type AppDomain,
  type AppProposal,
  isMcpServerRequest,
} from '@n8n-loop/protocol';
import {type ComponentType, createContext, useContext} from 'react';

import type {ProposalCardProps} from '@/components/proposal-card';
import {McpProposalCard} from '@/features/mcp';
import {MemoryProposalCard} from '@/features/memory/memory-proposal-card';
import {SettingsProposalCard} from '@/features/settings';
import {ThreadProposalCard} from '@/features/threads/thread-proposal-card';
import {WorktreeProposalCard} from '@/features/worktrees/worktree-proposal-card';

import type {ApprovalItem, ToolItem} from './group-items';
import type {Answer, Item} from './transcript-reducer';

/**
 * The ids of approved proposals that show their target live: only the newest one per server, so a thread that
 * turned slack off and on again shows slack once, not once per card.
 */
export const LiveProposals = createContext<ReadonlySet<string> | null>(null);

/** The newest approved proposal for each MCP server in `items`. */
export function liveProposalIds(items: Item[]): Set<string> {
  const newest = new Map<string, string>();

  for (const item of items) {
    if (item.kind !== 'approval' || item.status !== 'approved') continue;
    if (item.action.kind !== 'app') continue;
    const {proposal} = item.action;
    if (proposal.domain !== 'mcp' || !isMcpServerRequest(proposal.request))
      continue;
    newest.set(proposal.request.name, item.id);
  }

  return new Set(newest.values());
}

/** The card for each domain's proposals. */
const CARDS: {
  [D in AppDomain]: ComponentType<
    ProposalCardProps<Extract<AppProposal, {domain: D}>>
  >;
} = {
  mcp: McpProposalCard,
  settings: SettingsProposalCard,
  memory: MemoryProposalCard,
  worktree: WorktreeProposalCard,
  thread: ThreadProposalCard,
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
  const live = useContext(LiveProposals);
  if (item.action.kind !== 'app') return null;
  const {proposal} = item.action;
  // A thread saved by a newer build can hold a domain this build has no card for; skip it rather than crash.
  const Card = CARDS[proposal.domain] as
    | ComponentType<ProposalCardProps>
    | undefined;

  if (!Card) return null;

  return (
    <Card
      proposal={proposal}
      status={item.status}
      live={live ? live.has(item.id) : true}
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
