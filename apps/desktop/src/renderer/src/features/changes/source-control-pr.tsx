import {
  type ChecksUnavailable,
  type ChecksView,
  type CreatePullRequestInput,
  hasConflicts,
  type PullRequestInfo,
} from '@n8n-loop/protocol/host-api/checks';
import type {Place} from '@n8n-loop/protocol/host-api/inputs';
import type {BranchPr} from '@n8n-loop/protocol/host-api/types';
import {
  CheckCircle2Icon,
  CheckIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  Loader2Icon,
  MessageSquareIcon,
  XCircleIcon,
} from 'lucide-react';
import {useState} from 'react';

import {EmptyState} from '@/components/empty-state';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {ChecksList} from '@/features/checks/checks-list';
import {PrComments} from '@/features/checks/pr-comments';
import {ReviewThreads} from '@/features/checks/review-threads';
import type {ChecksApi} from '@/features/checks/use-checks';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

const UNAVAILABLE_TEXT: Record<
  ChecksUnavailable,
  {title: string; detail: string}
> = {
  'no-repo': {
    title: 'No repository',
    detail: "None of this checkout's folders is a git repository.",
  },
  cloud: {
    title: 'Not on this computer',
    detail:
      "Pull request details aren't available for a checkout on the workspace's cloud machine yet.",
  },
  'no-gh': {
    title: 'GitHub CLI not found',
    detail:
      'Install the `gh` command to see this branch’s pull request, checks, and review threads.',
  },
  'no-auth': {
    title: 'Not signed in',
    detail: 'Run `gh auth login` in a terminal, then come back to this tab.',
  },
  'not-github': {
    title: 'Not a GitHub repository',
    detail: "This repository's remote isn't on github.com.",
  },
  'default-branch': {
    title: 'On the default branch',
    detail: 'Switch to a feature branch before creating a pull request.',
  },
};

export interface PrGlanceSummary {
  passed: number;
  failed: number;
  pending: number;
  total: number;
  openThreads: number;
  reviewDecision: string | null;
}

function summarizeChecksView(view: ChecksView | null): PrGlanceSummary | null {
  if (view?.kind !== 'pr') return null;
  const passed = view.checks.filter(c => c.bucket === 'pass').length;
  const failed = view.checks.filter(c => c.bucket === 'fail').length;
  const pending = view.checks.filter(c => c.bucket === 'pending').length;
  const openThreads = view.threads.filter(t => !t.resolved).length;

  return {
    passed,
    failed,
    pending,
    total: view.checks.length,
    openThreads,
    reviewDecision: view.pr.reviewDecision,
  };
}

function prStateMeta(
  state: BranchPr['state'] | PullRequestInfo['state'],
  isDraft?: boolean,
) {
  if (isDraft || state === 'draft') {
    return {
      icon: GitPullRequestDraftIcon,
      label: 'Draft',
      iconClass: 'text-muted-soft',
      pillClass: 'bg-surface text-muted-ink',
    };
  }

  if (state === 'merged' || state === 'MERGED') {
    return {
      icon: GitMergeIcon,
      label: 'Merged',
      iconClass: 'text-muted-ink',
      pillClass: 'bg-surface text-ink',
    };
  }

  if (state === 'closed' || state === 'CLOSED') {
    return {
      icon: GitPullRequestClosedIcon,
      label: 'Closed',
      iconClass: 'text-error-ink',
      pillClass: 'bg-surface text-error-ink',
    };
  }

  return {
    icon: GitPullRequestIcon,
    label: 'Open',
    iconClass: 'text-diff-insert-ink',
    pillClass: 'bg-diff-insert-bg text-diff-insert-ink',
  };
}

function formatReviewDecision(decision: string | null): {
  label: string;
  tone: 'good' | 'warn' | 'muted';
} {
  if (decision === 'APPROVED') return {label: 'Approved', tone: 'good'};
  if (decision === 'CHANGES_REQUESTED') return {label: 'Changes', tone: 'warn'};
  if (decision === 'REVIEW_REQUIRED') return {label: 'Pending', tone: 'muted'};

  return {label: 'None', tone: 'muted'};
}

/**
 * Elevated 2-line PR glance card pinned in the Source Control header.
 * Clicking it switches to the PR tab.
 */
export function PrGlanceStrip({
  pr,
  view,
  active,
  onClick,
}: {
  pr: {
    number: number;
    title: string;
    state: BranchPr['state'] | PullRequestInfo['state'];
    isDraft?: boolean;
  };
  view: ChecksView | null;
  active: boolean;
  onClick: () => void;
}) {
  const summary = summarizeChecksView(view);
  const meta = prStateMeta(pr.state, pr.isDraft);
  const Icon = meta.icon;
  const review = summary ? formatReviewDecision(summary.reviewDecision) : null;

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'mt-2.5 flex w-full cursor-pointer items-center gap-2 rounded-(--radius-sm) px-2.5 py-2 text-left transition-colors',
        active
          ? 'bg-selected/12 ring-1 ring-selected/25'
          : 'bg-surface hover:bg-floor-hover',
      )}
    >
      <Icon size={13} className={cn('shrink-0', meta.iconClass)} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[12px] font-semibold text-ink tabular-nums">
            #{pr.number}
          </span>
          <span className="truncate text-[12px] text-muted-soft">
            {pr.title}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-2.5 text-[11px] text-muted-soft tabular-nums">
          {summary ? (
            <>
              {summary.total > 0 && (
                <span className="inline-flex items-center gap-1">
                  {summary.failed > 0 ? (
                    <XCircleIcon size={10} className="text-diff-delete-ink" />
                  ) : summary.pending > 0 ? (
                    <Loader2Icon size={10} className="animate-spin" />
                  ) : (
                    <CheckCircle2Icon
                      size={10}
                      className="text-diff-insert-ink"
                    />
                  )}
                  {summary.passed}/{summary.total} checks
                </span>
              )}
              {summary.openThreads > 0 && (
                <span className="inline-flex items-center gap-1">
                  <MessageSquareIcon size={10} />
                  {summary.openThreads} open
                </span>
              )}
              {review?.tone === 'good' && (
                <span className="inline-flex items-center gap-0.5 text-diff-insert-ink">
                  <CheckIcon size={10} />
                  Approved
                </span>
              )}
              {review?.tone === 'warn' && (
                <span className="inline-flex items-center gap-0.5 text-diff-delete-ink">
                  Changes requested
                </span>
              )}
              {summary.total === 0 &&
                summary.openThreads === 0 &&
                review?.tone === 'muted' && <span>{meta.label}</span>}
            </>
          ) : (
            <span>{meta.label}</span>
          )}
        </div>
      </div>
      <ChevronRightIcon size={13} className="shrink-0 text-muted-soft" />
    </button>
  );
}

/** The form that opens a pull request for the checkout's branch, shown when it doesn't have one yet. */
function CreatePrForm({
  place,
  onCreated,
}: {
  place: Place;
  onCreated: () => void;
}) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [base, setBase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!title.trim()) return;
    setBusy(true);
    setError(null);

    const input: CreatePullRequestInput = {
      title: title.trim(),
      body,
      ...(base.trim() ? {base: base.trim()} : {}),
    };

    try {
      await host.createPullRequest(place, input);
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      <p className="type-small font-semibold text-ink">No pull request yet</p>
      <p className="type-caption text-muted-ink">
        Open one for this branch to see its checks and review comments here.
      </p>
      <Input
        value={title}
        onChange={e => setTitle(e.target.value)}
        placeholder="Title"
      />
      <Textarea
        value={body}
        onChange={e => setBody(e.target.value)}
        placeholder="Description"
        className="min-h-20"
      />
      <Input
        value={base}
        onChange={e => setBase(e.target.value)}
        placeholder="Base branch (default: the repository's default)"
      />
      {error && <p className="type-caption text-error-ink">{error}</p>}
      <Button
        size="sm"
        className="self-start"
        disabled={!title.trim() || busy}
        onClick={() => void submit()}
      >
        Create pull request
      </Button>
    </div>
  );
}

/** The PR tab body inside Source Control (2A style), wired to the real Checks API. */
export function SourceControlPrTab({
  place,
  checks,
  branchPr,
}: {
  place: Place | undefined;
  checks: ChecksApi;
  branchPr: BranchPr | null;
}) {
  const {view, loadError, error, act} = checks;

  if (!place) {
    if (branchPr) {
      const meta = prStateMeta(branchPr.state);
      const Icon = meta.icon;

      return (
        <div className="space-y-3 px-3.5 py-3.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[11px]">
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium',
                    meta.pillClass,
                  )}
                >
                  <Icon size={11} />
                  {meta.label}
                </span>
                <span className="font-mono text-muted-soft tabular-nums">
                  #{branchPr.number}
                </span>
              </div>
              <h3 className="mt-2 text-[14px] leading-snug font-semibold text-ink">
                {branchPr.title}
              </h3>
            </div>
            <a
              href={branchPr.url}
              target="_blank"
              rel="noreferrer"
              className="flex shrink-0 items-center gap-1 rounded-(--radius-sm) bg-surface px-2 py-1 text-[11px] font-medium text-muted-soft transition-colors hover:bg-floor-hover hover:text-ink"
            >
              GitHub
              <ExternalLinkIcon size={11} />
            </a>
          </div>
          <p className="text-[12px] text-muted-soft">
            Detailed checks and review threads are only available for local
            checkouts.
          </p>
        </div>
      );
    }

    return (
      <EmptyState
        title="No checkout"
        detail="Open a local workspace to see its pull request and checks."
      />
    );
  }

  if (!view) {
    return loadError ? (
      <EmptyState title="Couldn't load the pull request" detail={loadError} />
    ) : (
      <p className="px-4 py-4 text-[12px] text-muted-soft">
        Loading pull request…
      </p>
    );
  }

  if (view.kind === 'unavailable') {
    const text = UNAVAILABLE_TEXT[view.reason];

    return <EmptyState title={text.title} detail={text.detail} />;
  }

  if (view.kind === 'no-pr') {
    return (
      <CreatePrForm place={place} onCreated={() => void checks.reload()} />
    );
  }

  const {pr, checks: checkRuns, threads, comments, viewer} = view;
  const summary = summarizeChecksView(view);
  const meta = prStateMeta(pr.state, pr.isDraft);
  const StateIcon = meta.icon;
  const review = formatReviewDecision(pr.reviewDecision);

  return (
    <div className="divide-y divide-hairline-soft">
      {/* PR hero */}
      <section className="space-y-3 px-3.5 py-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium',
                  meta.pillClass,
                )}
              >
                <StateIcon size={11} />
                {meta.label}
              </span>
              <span className="font-mono text-muted-soft tabular-nums">
                #{pr.number}
              </span>
              <span className="text-muted-soft">into</span>
              <span className="truncate font-mono text-muted-soft">
                {pr.baseRefName}
              </span>
            </div>
            <h3 className="mt-2 text-[14px] leading-snug font-semibold text-ink">
              {pr.title}
            </h3>
          </div>
          <a
            href={pr.url}
            target="_blank"
            rel="noreferrer"
            className="flex shrink-0 items-center gap-1 rounded-(--radius-sm) bg-surface px-2 py-1 text-[11px] font-medium text-muted-soft transition-colors hover:bg-floor-hover hover:text-ink"
          >
            GitHub
            <ExternalLinkIcon size={11} />
          </a>
        </div>

        {/* 3-up glance strip */}
        {summary && (
          <div className="grid grid-cols-3 gap-1.5">
            <div className="rounded-(--radius-sm) bg-surface px-2.5 py-2">
              <div className="text-[10px] text-muted-soft">Checks</div>
              <div className="mt-0.5 flex items-center gap-1 font-mono text-[12px] font-medium text-ink tabular-nums">
                {summary.failed > 0 ? (
                  <XCircleIcon size={11} className="text-diff-delete-ink" />
                ) : summary.pending > 0 ? (
                  <Loader2Icon
                    size={11}
                    className="animate-spin text-muted-soft"
                  />
                ) : (
                  <CheckCircle2Icon
                    size={11}
                    className={
                      summary.total > 0
                        ? 'text-diff-insert-ink'
                        : 'text-muted-soft'
                    }
                  />
                )}
                {summary.total > 0 ? `${summary.passed}/${summary.total}` : '—'}
              </div>
            </div>
            <div className="rounded-(--radius-sm) bg-surface px-2.5 py-2">
              <div className="text-[10px] text-muted-soft">Review</div>
              <div
                className={cn(
                  'mt-0.5 flex items-center gap-1 text-[12px] font-medium',
                  review.tone === 'good'
                    ? 'text-diff-insert-ink'
                    : review.tone === 'warn'
                      ? 'text-diff-delete-ink'
                      : 'text-muted-soft',
                )}
              >
                {review.tone === 'good' && <CheckIcon size={11} />}
                <span className="truncate">{review.label}</span>
              </div>
            </div>
            <div className="rounded-(--radius-sm) bg-surface px-2.5 py-2">
              <div className="text-[10px] text-muted-soft">Threads</div>
              <div className="mt-0.5 flex items-center gap-1 font-mono text-[12px] font-medium text-ink tabular-nums">
                <MessageSquareIcon size={11} className="text-muted-soft" />
                {summary.openThreads} open
              </div>
            </div>
          </div>
        )}

        {hasConflicts(pr) && (
          <p className="rounded-(--radius-sm) bg-surface px-2.5 py-2 text-[12px] text-error-ink">
            This branch has conflicts with {pr.baseRefName}. Resolve them before
            merging.
          </p>
        )}
        {error && (
          <p className="rounded-(--radius-sm) bg-surface px-2.5 py-2 text-[12px] text-error-ink">
            {error}
          </p>
        )}
      </section>

      {/* Checks */}
      <section className="py-2">
        <ChecksList place={place} checks={checkRuns} />
      </section>

      {/* Review threads */}
      {threads.length > 0 && (
        <section className="px-1.5 py-2">
          <ReviewThreads
            pr={pr.number}
            threads={threads}
            viewer={viewer}
            act={act}
          />
        </section>
      )}

      {/* Top-level PR comments */}
      <section className="px-1.5 py-1">
        <PrComments key={pr.url} pr={pr.url} comments={comments} act={act} />
      </section>
    </div>
  );
}
