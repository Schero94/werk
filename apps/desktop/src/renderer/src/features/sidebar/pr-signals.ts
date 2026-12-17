import type {BranchPr} from '@n8n-loop/protocol/host-api/types';

const STATE_WORD: Record<BranchPr['state'], string> = {
  draft: 'Draft',
  open: 'Open',
  merged: 'Merged',
  closed: 'Closed',
};

const REVIEW_WORD: Record<NonNullable<BranchPr['review']>, string> = {
  approved: 'Approved',
  changes: 'Changes requested',
  awaiting: 'Awaiting review',
};

const CHECKS_WORD: Record<NonNullable<BranchPr['checks']>, string> = {
  failure: 'CI failed',
  pending: 'CI running',
  success: 'CI passed',
};

/** What a PR mark shows beside its state's icon. Only an open or draft PR says how review and CI stand. */
export interface PrSignals {
  /** A dot on the icon while CI fails or runs. */
  dot: 'failure' | 'pending' | null;
  approved: boolean;
  changes: boolean;
}

const live = (pr: BranchPr) => pr.state === 'open' || pr.state === 'draft';

export function prSignals(pr: BranchPr): PrSignals {
  const open = live(pr);

  return {
    dot:
      open && (pr.checks === 'failure' || pr.checks === 'pending')
        ? pr.checks
        : null,
    approved: open && pr.review === 'approved',
    changes: open && pr.review === 'changes',
  };
}

/** The mark's tooltip: its state and number, title, review and CI while it's open, and where a click goes. */
export function prTitle(pr: BranchPr): string {
  const open = live(pr);
  // A draft isn't asking for review yet.
  const review =
    open &&
    pr.review &&
    !(pr.state === 'draft' && pr.review === 'awaiting') &&
    REVIEW_WORD[pr.review];

  return [
    `${STATE_WORD[pr.state]} #${pr.number}`,
    pr.title,
    review,
    open && pr.checks && CHECKS_WORD[pr.checks],
    'Open on GitHub',
  ]
    .filter(Boolean)
    .join(' · ');
}
