import type {
  FindingSeverity,
  ReviewFinding,
} from '@n8n-loop/protocol/host-api/review';
import {
  CheckIcon,
  LoaderIcon,
  RefreshCwIcon,
  SparklesIcon,
  Undo2Icon,
} from 'lucide-react';
import type {ReactNode} from 'react';

import {Button} from '@/components/ui/button';
import {
  SidebarLabel,
  SidebarMeta,
  SidebarRow,
  SidebarRowMain,
  SidebarSection,
} from '@/features/sidebar/sidebar-parts';
import {cn} from '@/lib/utils';

import {Inline} from './ask-card';
import type {DiffNote} from './diff-viewer';
import {lineLabel} from './review';
import type {ReviewApi} from './use-review';

const SEVERITY: Record<
  FindingSeverity,
  {label: string; group: string; dot: string; pill: string}
> = {
  must: {
    label: 'Must fix',
    group: 'Must fix',
    dot: 'bg-error-ink',
    pill: 'bg-error-soft text-error-ink',
  },
  should: {
    label: 'Should fix',
    group: 'Should fix',
    dot: 'bg-warning-ink',
    pill: 'bg-warning-soft text-warning-ink',
  },
  nit: {
    label: 'Nit',
    group: 'Nits',
    dot: 'bg-muted-soft',
    pill: 'border border-hairline text-muted-ink',
  },
  good: {
    label: 'Looks good',
    group: 'Looks good',
    dot: 'bg-success-ink',
    pill: 'bg-success-soft text-success-ink',
  },
};

const ORDER: FindingSeverity[] = ['must', 'should', 'nit', 'good'];

export const findingAnchor = (id: string) => `finding-${id}`;

/** Findings that ask for a decision: everything but what was done well. */
const actionable = (fs: ReviewFinding[]) =>
  fs.filter(f => f.severity !== 'good');

function verdict(fs: ReviewFinding[]) {
  if (fs.some(f => f.severity === 'must'))
    return {
      text: 'Changes requested',
      className: 'bg-error-soft text-error-ink',
    };
  if (fs.some(f => f.severity === 'should'))
    return {
      text: 'Worth fixing',
      className: 'bg-warning-soft text-warning-ink',
    };
  if (fs.some(f => f.severity === 'nit'))
    return {
      text: 'Minor comments',
      className: 'bg-surface-card text-muted-ink',
    };

  return {text: 'Looks good', className: 'bg-success-soft text-success-ink'};
}

function Pill({severity}: {severity: FindingSeverity}) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-full px-1.5 type-caption leading-5 font-medium',
        SEVERITY[severity].pill,
      )}
    >
      {SEVERITY[severity].label}
    </span>
  );
}

/** A finding under its lines, in the same box as a question or a comment. */
function FindingNote({
  finding: f,
  onDecide,
}: {
  finding: ReviewFinding;
  onDecide: (decision: 'added' | 'dismissed' | null) => void;
}) {
  // Decided: one line, so the diff reads on. An added finding's text is in the pending comment shown under it.
  if (f.decision) {
    return (
      <div
        id={findingAnchor(f.id)}
        className="flex h-9 items-center gap-2 rounded-[12px] border border-hairline bg-surface pr-1.5 pl-3 type-caption text-muted-ink"
      >
        <span
          className={cn(
            'size-1.5 shrink-0 rounded-full',
            SEVERITY[f.severity].dot,
          )}
        />
        <span
          className={cn(
            'min-w-0 truncate',
            f.decision === 'dismissed' && 'line-through',
          )}
        >
          {f.title}
        </span>
        <span aria-hidden>·</span>
        <span className="shrink-0 font-medium text-ink">
          {f.decision === 'added' ? 'In your review' : 'Dismissed'}
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto h-6 rounded-full px-2.5 text-muted-soft hover:text-ink"
          onClick={() => onDecide(null)}
        >
          <Undo2Icon size={12} />
          Undo
        </Button>
      </div>
    );
  }

  return (
    <div
      id={findingAnchor(f.id)}
      className="rounded-[16px] border border-hairline bg-surface pt-2.5 pr-2 pb-3 pl-4 shadow-(--shadow-md)"
    >
      <div className="flex h-6 items-center gap-1.5 type-caption text-muted-soft">
        <SparklesIcon size={12} className="text-accent-3" />
        <span className="font-medium text-muted-ink">Review</span>
        <span aria-hidden>·</span>
        <span>{lineLabel({side: 'new', ...f})}</span>
        <span className="ml-auto">
          <Pill severity={f.severity} />
        </span>
      </div>
      <p className="mt-1 pr-2 font-medium text-pretty text-ink">{f.title}</p>
      <p className="mt-1 pr-2 leading-relaxed whitespace-pre-wrap text-pretty text-body">
        <Inline text={f.comment} />
      </p>
      {f.suggestion && (
        <div className="mt-3 mr-2 overflow-hidden rounded-[10px] border border-hairline">
          <div className="border-b border-hairline px-3 py-1 type-caption text-muted-ink">
            Suggested change
          </div>
          <pre className="overflow-x-auto bg-diff-insert-line/40 px-3 py-2 font-mono text-[12px] leading-[19px] text-ink">
            {f.suggestion}
          </pre>
        </div>
      )}
      {f.severity !== 'good' && (
        <div className="mt-3 flex items-center gap-1.5">
          <Button size="sm" onClick={() => onDecide('added')}>
            Add to review
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-ink"
            onClick={() => onDecide('dismissed')}
          >
            Dismiss
          </Button>
        </div>
      )}
    </div>
  );
}

/** The findings on a file, as notes under the lines they're about. */
export function findingNotes(review: ReviewApi, path: string): DiffNote[] {
  return (review.findings?.findings ?? [])
    .filter(f => f.path === path)
    .map(f => ({
      key: findingAnchor(f.id),
      side: 'new' as const,
      line: f.endLine,
      node: (
        <FindingNote
          finding={f}
          onDecide={d => review.decideFinding(f.id, d)}
        />
      ),
    }));
}

/**
 * The Review tab: the model reviews the changes and its findings show on the lines they're about. Adding one to the
 * review makes it a pending comment, so "Review changes" sends it to the agent with the rest.
 */
export function ReviewBody({
  review,
  paths,
  renderFile,
}: {
  review: ReviewApi;
  /** The files changed now; findings only show on these. */
  paths: string[];
  renderFile: (path: string) => ReactNode;
}) {
  const {findings: result, reviewing, reviewError, findingsStale} = review;

  if (!result) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-(--radius-card) border border-dashed border-hairline py-16 text-center text-muted-ink">
        {reviewing ? (
          <>
            <LoaderIcon size={20} className="animate-spin" />
            <span className="text-[14px] font-medium text-ink">
              Reviewing the changes…
            </span>
            <span className="max-w-[48ch] text-[12px]">
              The thread’s model reads the diff and the conversation, then flags
              bugs and risks on the lines they’re in. This can take a minute or
              two.
            </span>
          </>
        ) : (
          <>
            <SparklesIcon size={20} strokeWidth={1.5} />
            <span className="text-[14px] font-medium text-ink">
              Review the changes
            </span>
            <span className="max-w-[48ch] text-[12px]">
              The thread’s model flags bugs and risks on the lines they’re in.
              Add the ones you agree with to your review.
            </span>
            {reviewError && (
              <span className="max-w-[60ch] text-[12px] text-error-ink">
                {reviewError}
              </span>
            )}
            <Button
              size="sm"
              disabled={paths.length === 0}
              onClick={review.runReview}
            >
              {reviewError ? 'Try again' : 'Review'}
            </Button>
          </>
        )}
      </div>
    );
  }

  const shown = result.findings.filter(f => paths.includes(f.path));
  const toDecide = actionable(shown);
  const decided = toDecide.filter(f => f.decision).length;
  const v = verdict(shown);
  const counts = ORDER.filter(s => s !== 'good')
    .map(s => [s, shown.filter(f => f.severity === s).length] as const)
    .filter(([, n]) => n > 0)
    .map(
      ([s, n]) =>
        `${n} ${s === 'nit' ? (n === 1 ? 'nit' : 'nits') : SEVERITY[s].label.toLowerCase()}`,
    );

  const flagged = paths.filter(p => shown.some(f => f.path === p));
  const clean = paths.filter(p => !flagged.includes(p));

  return (
    <div className="flex flex-col gap-10 pb-12">
      <section className="flex flex-col gap-2">
        {(findingsStale || reviewError) && (
          <div className="mb-2 flex items-center gap-3 rounded-(--radius-control) border border-hairline bg-surface-card px-3 py-2 text-[13px]">
            <span
              className={cn(
                'min-w-0 flex-1',
                reviewError ? 'text-error-ink' : 'text-muted-ink',
              )}
            >
              {reviewError ?? 'The files changed since this review was made.'}
            </span>
          </div>
        )}
        <div className="flex items-center gap-2.5">
          <span
            className={cn(
              'shrink-0 rounded-full px-2 type-small leading-6 font-medium',
              v.className,
            )}
          >
            {v.text}
          </span>
          <span className="min-w-0 flex-1 truncate text-[13px] text-muted-ink">
            {counts.join(' · ')}
          </span>
          {toDecide.length > 0 && (
            <span className="shrink-0 text-[12px] text-muted-ink tabular-nums">
              {decided} / {toDecide.length} decided
            </span>
          )}
          <Button
            variant={findingsStale ? 'outline' : 'ghost'}
            size="sm"
            className={cn('shrink-0', !findingsStale && 'text-muted-ink')}
            disabled={reviewing}
            onClick={review.runReview}
          >
            {reviewing ? (
              <LoaderIcon size={14} className="animate-spin" />
            ) : (
              <RefreshCwIcon size={14} />
            )}
            Review again
          </Button>
        </div>
        {result.summary && (
          <p className="max-w-[72ch] leading-relaxed text-body">
            <Inline text={result.summary} />
          </p>
        )}
      </section>
      {flagged.length > 0 && (
        <div className="flex flex-col gap-4">{flagged.map(renderFile)}</div>
      )}
      {clean.length > 0 && (
        <div className="flex flex-col gap-4 border-t border-hairline pt-8">
          <h2 className="-mb-2 type-caption font-medium text-muted-soft">
            Nothing to flag
          </h2>
          {clean.map(renderFile)}
        </div>
      )}
    </div>
  );
}

/** The sidebar in Review mode: findings by how much they matter, each going to its lines. */
export function ReviewNav({
  review,
  paths,
  onSelect,
}: {
  review: ReviewApi;
  paths: string[];
  /** Scrolls to a file, for a finding whose note isn't drawn yet. */
  onSelect: (path: string) => void;
}) {
  const findings = (review.findings?.findings ?? []).filter(f =>
    paths.includes(f.path),
  );

  const go = (f: ReviewFinding) => {
    const el = document.getElementById(findingAnchor(f.id));
    if (el) el.scrollIntoView({block: 'center'});
    else onSelect(f.path);
  };

  if (findings.length === 0)
    return (
      <>
        <SidebarSection>Review</SidebarSection>
        <p className="px-2 type-caption text-muted-ink">Nothing to flag.</p>
      </>
    );

  return (
    <>
      {ORDER.map(sev => {
        const items = findings.filter(f => f.severity === sev);
        if (!items.length) return null;

        return (
          <div key={sev} className="mb-4">
            <SidebarSection>{SEVERITY[sev].group}</SidebarSection>
            <nav className="flex flex-col gap-px">
              {items.map(f => (
                <SidebarRow key={f.id} className="h-auto min-h-[30px]">
                  <SidebarRowMain
                    className="items-start py-1.5"
                    title={`${f.title}\n${f.path}`}
                    onClick={() => go(f)}
                  >
                    <span className="flex h-[18px] w-3 shrink-0 items-center justify-center">
                      <span
                        className={cn(
                          'size-1.5 rounded-full',
                          SEVERITY[f.severity].dot,
                        )}
                      />
                    </span>
                    <SidebarLabel
                      className={cn(
                        'line-clamp-2 whitespace-normal',
                        f.decision && 'text-muted-ink',
                        f.decision === 'dismissed' && 'line-through',
                      )}
                    >
                      {f.title}
                    </SidebarLabel>
                    {f.decision === 'added' ? (
                      <CheckIcon
                        size={13}
                        className="mt-0.5 shrink-0 text-success-ink"
                      />
                    ) : (
                      <SidebarMeta className="mt-0.5">
                        L{f.startLine}
                      </SidebarMeta>
                    )}
                  </SidebarRowMain>
                </SidebarRow>
              ))}
            </nav>
          </div>
        );
      })}
    </>
  );
}
