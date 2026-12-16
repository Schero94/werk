import type {
  LinkPreviewIssue,
  LinkPreviewMatch,
  LinkPreviewResult,
  LinkPreviewSource,
} from '@n8n-loop/protocol/host-api/link-preview';
import {
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  useRef,
  useState,
} from 'react';

import {SourceIcon} from '@/features/todos/source-icons';
import {WorkflowRing} from '@/features/todos/workflow-ring';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

import {SpinnerIcon} from './icons';
import {
  PreviewCard,
  PreviewCardContent,
  PreviewCardTrigger,
} from './ui/preview-card';

const SOURCE_LABEL: Record<LinkPreviewSource, string> = {linear: 'Linear'};

const OPEN_DELAY_MS = 400;
/** The card waits this long for a quick answer, so a cached issue or an app that isn't connected never flashes "Loading". */
const QUICK_ANSWER_MS = 150;

/**
 * A link to an item in a connected app (a Linear issue) that shows the item's details on hover. The details are only
 * fetched once the card opens. When the app isn't connected no card shows, and the link works as any other.
 *
 * `open` always follows Base UI's own choice, so its hover-out and Escape handling stay in charge; the card is held
 * back while the answer loads by hiding it, not by keeping it closed.
 */
export function PreviewLink({
  match,
  href,
  children,
  ...props
}: ComponentProps<'a'> & {
  match: LinkPreviewMatch;
  href: string;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<LinkPreviewResult>();
  // Hidden just after a first opening, so a quick answer shows without a "Loading" flash before it.
  const [held, setHeld] = useState(false);
  const reveal = useRef<ReturnType<typeof setTimeout>>(undefined);

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    clearTimeout(reveal.current);
    if (!next || result?.state === 'unsupported') return;

    // An issue shown last time shows at once, and is refreshed when the answer comes; a failure is tried afresh.
    if (result?.state !== 'ok' && result?.state !== 'not-found') {
      setResult(undefined);
      setHeld(true);
      reveal.current = setTimeout(() => setHeld(false), QUICK_ANSWER_MS);
    }

    void host
      .linkPreview(href)
      .catch((err: unknown): LinkPreviewResult => ({
        state: 'error',
        ...match,
        error: err instanceof Error ? err.message : String(err),
      }))
      .then(answer => {
        clearTimeout(reveal.current);
        setResult(answer);
        setHeld(false);
      });
  };

  return (
    <PreviewCard open={open} onOpenChange={onOpenChange}>
      <PreviewCardTrigger {...props} href={href} delay={OPEN_DELAY_MS}>
        {children}
      </PreviewCardTrigger>
      {result?.state !== 'unsupported' && (
        <PreviewCardContent className={cn(held && 'invisible')}>
          <PreviewBody match={match} result={result} />
        </PreviewCardContent>
      )}
    </PreviewCard>
  );
}

function PreviewBody({
  match,
  result,
}: {
  match: LinkPreviewMatch;
  result: LinkPreviewResult | undefined;
}) {
  const app = SOURCE_LABEL[match.source];

  switch (result?.state) {
    case undefined:
      return (
        <Note match={match}>
          <SpinnerIcon size={12} className="text-muted-ink" />
          Loading from {app}…
        </Note>
      );
    case 'ok':
      return <IssueCard issue={result.preview} />;
    case 'needs-auth':
      return (
        <Note match={match}>Sign in to {app} to see this issue here.</Note>
      );
    case 'not-found':
      return (
        <Note match={match}>
          {app} can't find this issue. It may be private or deleted.
        </Note>
      );
    default:
      return <Note match={match}>Couldn't load this issue from {app}.</Note>;
  }
}

function Heading({
  source,
  label,
  children,
}: {
  source: LinkPreviewSource;
  label: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1.5 type-caption text-muted-ink">
      <SourceIcon source={source} size={13} className="shrink-0" />
      <span className="font-mono">{label}</span>
      {children}
    </div>
  );
}

function Note({
  match,
  children,
}: {
  match: LinkPreviewMatch;
  children: ReactNode;
}) {
  return (
    <>
      <Heading source={match.source} label={match.key} />
      <div className="flex items-center gap-1.5 text-muted-ink">{children}</div>
    </>
  );
}

function IssueCard({issue}: {issue: LinkPreviewIssue}) {
  const details = [
    issue.assignee ?? 'Unassigned',
    issue.priority && `${issue.priority} priority`,
    issue.team,
  ].filter(Boolean);

  return (
    <>
      <Heading source={issue.source} label={issue.key}>
        {issue.status && (
          <span className="ml-auto flex min-w-0 items-center gap-1 text-body">
            <WorkflowRing type={issue.status.type} size={13} />
            <span className="truncate">{issue.status.name}</span>
          </span>
        )}
      </Heading>
      <div className="line-clamp-2 type-body-strong text-ink">
        {issue.title}
      </div>
      <div className="truncate type-caption text-muted-ink">
        {details.join(' · ')}
      </div>
    </>
  );
}
