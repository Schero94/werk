import {
  type ChecksUnavailable,
  checksStatus,
  type CreatePullRequestInput,
  hasConflicts,
} from '@n8n-loop/protocol/host-api/checks';
import type {Place} from '@n8n-loop/protocol/host-api/inputs';
import {ExternalLinkIcon, GitPullRequestIcon} from 'lucide-react';
import {useEffect, useState} from 'react';

import type {PanelBadge} from '@/app/right-panel';
import {EmptyState} from '@/components/empty-state';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {host} from '@/lib/host';

import {ChecksList} from './checks-list';
import {PrComments} from './pr-comments';
import {ReviewThreads} from './review-threads';
import {useChecks} from './use-checks';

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
      "Checks aren't available for a checkout on the workspace's cloud machine yet.",
  },
  'no-gh': {
    title: 'GitHub CLI not found',
    detail:
      'Install the `gh` command to see this branch’s pull request and checks.',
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

/** The right panel's Checks tab: the checkout's pull request, its CI checks and review comments. */
export function ChecksPanel(props: {
  place: Place | null;
  /** Whether the tab is in front, so it polls only while seen. */
  active: boolean;
  /** How the pull request's checks stand, for the tab's dot; null when there's no pull request. */
  onStatus: (status: Exclude<PanelBadge, number> | null) => void;
  /** Whether the branch has a pull request open; null until this has loaded. */
  onHasPr: (hasPr: boolean | null) => void;
}) {
  const {place, active, onStatus, onHasPr} = props;
  const {view, loadError, error, reload, act} = useChecks(place, active);

  const status = view?.kind === 'pr' ? checksStatus(view.checks) : null;
  const hasPr =
    view?.kind === 'pr' ? true : view?.kind === 'no-pr' ? false : null;

  useEffect(() => {
    onStatus(status);
  }, [status, onStatus]);

  useEffect(() => {
    onHasPr(hasPr);
  }, [hasPr, onHasPr]);

  // Closed, it no longer knows: the tab's dot and Source Control's PR button mustn't keep this checkout's answer.
  useEffect(
    () => () => {
      onStatus(null);
      onHasPr(null);
    },
    [onStatus, onHasPr],
  );

  if (!place)
    return (
      <EmptyState
        title="No checkout"
        detail="Open a workspace to see its pull request."
      />
    );

  if (!view)
    return loadError ? (
      <EmptyState title="Couldn't load the pull request" detail={loadError} />
    ) : (
      <p className="px-4 py-3 type-caption text-muted-soft">Loading…</p>
    );

  if (view.kind === 'unavailable') {
    const text = UNAVAILABLE_TEXT[view.reason];

    return <EmptyState title={text.title} detail={text.detail} />;
  }

  if (view.kind === 'no-pr')
    return (
      <CreatePrForm
        key={`${place.projectId}:${place.worktreeId}`}
        place={place}
        onCreated={reload}
      />
    );

  const {pr, checks, threads, comments, viewer} = view;

  return (
    <div className="flex flex-col overflow-y-auto">
      <div className="flex items-start gap-2 border-b border-hairline-soft px-4 py-3">
        <GitPullRequestIcon
          size={16}
          className="mt-0.5 shrink-0 text-muted-ink"
        />
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => window.open(pr.url, '_blank')}
            className="flex items-center gap-1 text-left type-small font-semibold text-ink hover:underline"
          >
            <span className="truncate">{pr.title}</span>
            <ExternalLinkIcon size={12} className="shrink-0 text-muted-ink" />
          </button>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge variant="outline">#{pr.number}</Badge>
            {pr.isDraft && <Badge variant="secondary">Draft</Badge>}
            {pr.reviewDecision && (
              <Badge variant="outline">
                {pr.reviewDecision.replaceAll('_', ' ')}
              </Badge>
            )}
            <span className="type-caption text-muted-ink">
              {pr.headRefName} → {pr.baseRefName}
            </span>
          </div>
        </div>
      </div>
      {hasConflicts(pr) && (
        <p className="border-b border-hairline-soft px-4 py-2 type-small text-error-ink">
          This branch has conflicts with {pr.baseRefName}. Resolve them before
          merging.
        </p>
      )}
      {error && (
        <p className="border-b border-hairline-soft px-4 py-2 type-small text-error-ink">
          {error}
        </p>
      )}
      <ChecksList place={place} checks={checks} />
      <ReviewThreads
        pr={pr.number}
        threads={threads}
        viewer={viewer}
        act={act}
      />
      {/* Keyed by URL, so a draft isn't sent to another pull request the checkout moves to. */}
      <PrComments key={pr.url} pr={pr.url} comments={comments} act={act} />
    </div>
  );
}
