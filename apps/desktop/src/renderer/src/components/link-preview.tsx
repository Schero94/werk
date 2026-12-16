import type {
  LinkPreviewIssue,
  LinkPreviewKind,
  LinkPreviewMatch,
  LinkPreviewResult,
  LinkPreviewSource,
} from '@n8n-loop/protocol/host-api/link-preview';
import {
  CircleCheckIcon,
  CircleDotIcon,
  CircleSlashIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  type LucideIcon,
} from 'lucide-react';
import {
  type ComponentProps,
  Fragment,
  type ReactElement,
  type ReactNode,
  useRef,
  useState,
} from 'react';

import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

import {SpinnerIcon} from './icons';
import {SourceIcon} from './source-icons';
import {
  PreviewCard,
  PreviewCardContent,
  PreviewCardTrigger,
} from './ui/preview-card';
import {WorkflowRing} from './workflow-ring';

const SOURCE_LABEL: Record<LinkPreviewSource, string> = {
  linear: 'Linear',
  github: 'GitHub',
};

const NOUN: Record<LinkPreviewKind, string> = {
  issue: 'issue',
  'pull-request': 'pull request',
};

const OPEN_DELAY_MS = 400;
/** The card waits this long for a quick answer, so a cached issue or an app that isn't connected never flashes "Loading". */
const QUICK_ANSWER_MS = 150;

/**
 * A link to an item in a connected app (a Linear issue, a GitHub issue or pull request) that shows the item's details
 * on hover. The details are only fetched once the card opens. When the app isn't connected or signed in no card shows,
 * and the link works as any other.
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
    if (!next) return;

    // An issue shown last time shows at once, and is refreshed when the answer comes; a failure is tried afresh. A link
    // with no card stays without one unless the answer brings one, so signing in to its app later shows its card.
    if (
      result?.state !== 'ok' &&
      result?.state !== 'not-found' &&
      result?.state !== 'unsupported'
    ) {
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
  const noun = NOUN[match.kind];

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
    case 'not-found':
      return (
        <Note match={match}>
          {app} can't find this {noun}. It may be private or deleted.
        </Note>
      );
    default:
      return (
        <Note match={match}>
          Couldn't load this {noun} from {app}.
        </Note>
      );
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
      <span className="truncate font-mono">{label}</span>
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

/** GitHub's own state icons and colours, as people know them from github.com. */
const GITHUB_STATE: Record<
  LinkPreviewKind,
  Partial<Record<string, [LucideIcon, string]>>
> = {
  issue: {
    unstarted: [CircleDotIcon, 'text-success-ink'],
    completed: [CircleCheckIcon, 'text-[#8957e5]'],
    canceled: [CircleSlashIcon, 'text-muted-ink'],
  },
  'pull-request': {
    unstarted: [GitPullRequestDraftIcon, 'text-muted-ink'],
    started: [GitPullRequestIcon, 'text-success-ink'],
    completed: [GitMergeIcon, 'text-[#8957e5]'],
    canceled: [GitPullRequestClosedIcon, 'text-error-ink'],
  },
};

function StatusIcon({issue}: {issue: LinkPreviewIssue}) {
  const type = issue.status?.type;
  const github =
    issue.source === 'github' && type && GITHUB_STATE[issue.kind][type];

  if (!github) return <WorkflowRing type={type} size={13} />;
  const [Icon, colour] = github;

  return <Icon size={13} className={cn('shrink-0', colour)} />;
}

function IssueCard({issue}: {issue: LinkPreviewIssue}) {
  const details: ReactNode[] = [
    issue.assignee ?? (issue.kind === 'issue' ? 'Unassigned' : undefined),
    issue.author && `opened by ${issue.author}`,
    issue.priority && `${issue.priority} priority`,
    issue.team,
    issue.diff && (
      <span key="diff">
        <span className="text-diff-insert-ink">+{issue.diff.additions}</span>{' '}
        <span className="text-diff-delete-ink">−{issue.diff.deletions}</span>
      </span>
    ),
  ].filter(Boolean);

  return (
    <>
      <Heading source={issue.source} label={issue.key}>
        {issue.status && (
          <span className="ml-auto flex min-w-0 items-center gap-1 text-body">
            <StatusIcon issue={issue} />
            <span className="truncate">{issue.status.name}</span>
          </span>
        )}
      </Heading>
      <div className="line-clamp-2 type-body-strong text-ink">
        {issue.title}
      </div>
      <div className="truncate type-caption text-muted-ink">
        {details.map((detail, i) => (
          <Fragment key={i}>
            {i > 0 && ' · '}
            {detail}
          </Fragment>
        ))}
      </div>
    </>
  );
}
