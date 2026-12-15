import type {
  Placement,
  WorktreeStatus,
} from '@n8n-loop/protocol/host-api/types';
import {
  AlertCircleIcon,
  ArrowDownToLineIcon,
  CheckIcon,
  LoaderIcon,
  RefreshCwIcon,
  XIcon,
} from 'lucide-react';
import {useEffect, useLayoutEffect, useRef, useState} from 'react';

import {
  ComposerTab,
  TAB_ACTION,
  TAB_ACTION_PRIMARY,
} from '@/components/composer-tab';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {host} from '@/lib/host';
import {notify} from '@/lib/notify';
import {cn} from '@/lib/utils';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const SNOOZE_MS = 48 * HOUR_MS;
const CONFIRM_HOLD_MS = 1500;
const EXIT_ANIM_MS = 260;
const SNOOZE_STORAGE_KEY = 'n8n-loop:stale-branch-snooze';

interface BannerFeedback {
  key: string;
  kind: 'done' | 'auto-pull-enabled';
  exiting: boolean;
}

function readSnoozes(): Record<string, number> {
  try {
    const raw = localStorage.getItem(SNOOZE_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }

    const now = Date.now();
    const out: Record<string, number> = {};

    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > now) out[k] = v;
    }

    return out;
  } catch {
    return {};
  }
}

function snoozeKey(key: string): Record<string, number> {
  const now = Date.now();
  const next: Record<string, number> = {};

  for (const [k, until] of Object.entries(readSnoozes())) {
    if (until > now) next[k] = until;
  }

  next[key] = now + SNOOZE_MS;

  try {
    localStorage.setItem(SNOOZE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors (e.g. private mode / quota).
  }

  return next;
}

function formatStaleAge(commitAt: number | undefined): string | null {
  if (!commitAt) return null;
  const ageMs = Date.now() - commitAt;
  if (ageMs < HOUR_MS) return null;
  if (ageMs >= 2 * WEEK_MS) return `${Math.floor(ageMs / WEEK_MS)}w old`;
  if (ageMs >= DAY_MS) return `${Math.floor(ageMs / DAY_MS)}d old`;

  return `${Math.floor(ageMs / HOUR_MS)}h old`;
}

function autoPullNoticeMessage(
  branch: string,
  busy: boolean,
  dirty: boolean,
  diverged: boolean,
): string {
  if (dirty) {
    return `Auto-pull enabled. ${branch} will update once changes are committed.`;
  }

  if (diverged) {
    return `Auto-pull enabled. ${branch} will update once commits are pushed.`;
  }

  if (busy) {
    return `Auto-pull enabled. ${branch} will update once this thread finishes.`;
  }

  return `Auto-pull enabled for ${branch}.`;
}

/**
 * Shown above the composer when Local is on the repository's default branch and behind `origin/<default>`.
 * Runs a throttled read-only fetch on mount and window focus (and fast-forwards when auto-pull is on, clean and idle).
 */
export function StaleBranchTab({
  projectId,
  placement,
  status,
  busy = false,
  pullQueued = false,
  integration = null,
  autoPull,
  onAutoPull,
  onRefresh,
}: {
  projectId: string | null;
  placement: Placement;
  status: Pick<WorktreeStatus, 'branch' | 'defaultBranch' | 'current'> | null;
  busy?: boolean;
  pullQueued?: boolean;
  /** The merge or rebase in progress in the checkout, from its conflicts, so Pull waits until it's finished. */
  integration?: 'merge' | 'rebase' | null;
  autoPull: boolean;
  onAutoPull: (on: boolean) => Promise<void>;
  onRefresh?: () => void;
}): React.JSX.Element | null {
  const key = projectId ? `${placement}:${projectId}` : null;
  const [pullingKey, setPullingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<BannerFeedback | null>(null);
  const [errorState, setErrorState] = useState<{
    key: string;
    message: string;
  } | null>(null);

  const [snoozes, setSnoozes] = useState<Record<string, number>>(readSnoozes);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const refreshRef = useRef(onRefresh);
  useLayoutEffect(() => {
    refreshRef.current = onRefresh;
  });

  const clearFeedbackTimers = () => {
    for (const t of timersRef.current) clearTimeout(t);
    timersRef.current = [];
  };

  useEffect(() => () => clearFeedbackTimers(), []);

  const showTransientFeedback = (
    targetKey: string,
    kind: BannerFeedback['kind'],
  ) => {
    clearFeedbackTimers();
    setFeedback({key: targetKey, kind, exiting: false});

    const exitTimer = setTimeout(() => {
      setFeedback(curr =>
        curr && curr.key === targetKey ? {...curr, exiting: true} : curr,
      );
    }, CONFIRM_HOLD_MS);

    const hideTimer = setTimeout(() => {
      setFeedback(curr => (curr && curr.key === targetKey ? null : curr));
    }, CONFIRM_HOLD_MS + EXIT_ANIM_MS);

    timersRef.current = [exitTimer, hideTimer];
  };

  // Throttled read-only fetch on project open and window focus; refreshes status when remote moved or auto-pulled.
  useEffect(() => {
    if (!projectId) return;
    let live = true;

    const check = () => {
      setSnoozes(readSnoozes());
      void host
        .checkDefaultBranch(projectId, placement)
        .then(res => {
          if (live && (res.fetched || res.pulled)) refreshRef.current?.();
        })
        .catch(() => undefined);
    };

    check();
    window.addEventListener('focus', check);

    return () => {
      live = false;
      window.removeEventListener('focus', check);
    };
  }, [projectId, placement]);

  const branch = status?.branch ?? null;
  const defaultBranch = status?.defaultBranch ?? null;
  const onDefault = Boolean(
    branch && defaultBranch && branch === defaultBranch,
  );

  const behind = onDefault ? (status?.current.upstreamBehind ?? 0) : 0;
  const age = onDefault ? formatStaleAge(status?.current.headCommitAt) : null;
  const dirty = Boolean(
    status &&
    (status.current.dirty > 0 ||
      status.current.conflicts > 0 ||
      status.current.unfinished),
  );

  const diverged = Boolean(status && (status.current.unpushed ?? 0) > 0);
  const conflicted = (status?.current.conflicts ?? 0) > 0;
  // Pulling mid-merge or mid-rebase fails, or adds conflicts to the open ones: say why Pull waits instead.
  const blocked = conflicted || Boolean(status?.current.unfinished);
  const blockedNote = !blocked
    ? null
    : integration
      ? `${integration} in progress`
      : conflicted
        ? 'unresolved conflicts'
        : 'merge or rebase in progress';

  // When a running thread finishes while auto-pull is on and the checkout is clean, fast-forward right away.
  const prevBusyRef = useRef(busy);
  useEffect(() => {
    const wasBusy = prevBusyRef.current;
    prevBusyRef.current = busy;

    if (
      !wasBusy ||
      busy ||
      !projectId ||
      !autoPull ||
      behind <= 0 ||
      dirty ||
      diverged ||
      pullQueued
    ) {
      return;
    }

    let live = true;
    void host
      .checkDefaultBranch(projectId, placement, true)
      .then(res => {
        if (live && (res.fetched || res.pulled)) refreshRef.current?.();
      })
      .catch(() => undefined);

    return () => {
      live = false;
    };
  }, [
    busy,
    projectId,
    placement,
    autoPull,
    behind,
    dirty,
    diverged,
    pullQueued,
  ]);

  if (!projectId || !key || !branch) return null;
  if (key in snoozes) return null;

  const pulling = pullingKey === key;
  const activeFeedback = feedback?.key === key ? feedback : null;
  const error = errorState?.key === key ? errorState.message : null;
  // GitQueueBar already shows a queued or running pull for this checkout.
  if (pullQueued && !activeFeedback && !error) return null;

  // When auto-pull is on and the checkout is clean and not diverged, it will fast-forward once idle: no need to nag.
  if (autoPull && busy && !dirty && !diverged && !activeFeedback && !error) {
    return null;
  }

  if (behind <= 0 && !activeFeedback && !error) return null;

  const autoPullNote = autoPull
    ? dirty
      ? 'uncommitted changes'
      : diverged
        ? 'unpushed commits'
        : null
    : null;

  const pull = async () => {
    if (pulling) return;
    setPullingKey(key);
    setErrorState(null);

    try {
      const res = await host.pullCurrent(projectId, placement);
      refreshRef.current?.();

      if (res.queued) return;

      if (res.conflicts.length > 0) {
        setErrorState({key, message: res.message});

        return;
      }

      if (res.warnings.length > 0) {
        setErrorState({key, message: res.warnings[0] ?? res.message});

        return;
      }

      showTransientFeedback(key, 'done');
    } catch (err) {
      setErrorState({
        key,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPullingKey(curr => (curr === key ? null : curr));
    }
  };

  const enableAutoPull = () => {
    setErrorState(null);

    if (busy && !dirty && !diverged) {
      showTransientFeedback(key, 'auto-pull-enabled');
    }

    void onAutoPull(true)
      .then(async () => {
        notify(autoPullNoticeMessage(branch, busy, dirty, diverged));
        if (busy || dirty || diverged) return;
        setPullingKey(key);

        try {
          const res = await host.checkDefaultBranch(projectId, placement, true);
          if (res.fetched || res.pulled) refreshRef.current?.();
          if (res.pulled) showTransientFeedback(key, 'done');
        } finally {
          setPullingKey(curr => (curr === key ? null : curr));
        }
      })
      .catch(err => {
        clearFeedbackTimers();
        setFeedback(null);
        setErrorState({
          key,
          message: err instanceof Error ? err.message : String(err),
        });
      });
  };

  if (activeFeedback) {
    return (
      <ComposerTab
        className={cn(
          'transition-[transform,opacity] duration-[260ms] ease-out',
          activeFeedback.exiting &&
            'pointer-events-none translate-y-4 opacity-0',
        )}
      >
        <div className="flex min-h-8 items-center gap-1.5 py-1 pr-2 pl-4 text-muted-ink">
          <CheckIcon size={12} className="shrink-0 text-ink" />
          <span className="truncate">
            {activeFeedback.kind === 'done' ? (
              <>
                <span className="font-medium text-ink">{branch}</span> is up to
                date with origin/{branch}.
              </>
            ) : (
              <>
                <span className="font-medium text-ink">Auto-pull enabled</span>
                <span className="text-muted-soft">
                  {' '}
                  · will pull once this thread finishes
                </span>
              </>
            )}
          </span>
        </div>
      </ComposerTab>
    );
  }

  return (
    <ComposerTab>
      <div className="flex min-h-8 items-center gap-1.5 py-1 pr-2 pl-4">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-ink">
          {pulling ? (
            <LoaderIcon
              size={12}
              className="shrink-0 animate-spin text-muted-soft"
            />
          ) : error ? (
            <AlertCircleIcon size={12} className="shrink-0 text-danger" />
          ) : (
            <ArrowDownToLineIcon
              size={12}
              className="shrink-0 text-muted-soft"
            />
          )}
          <span className="truncate">
            {pulling ? (
              <>
                Pulling <span className="font-medium text-ink">{branch}</span>…
              </>
            ) : error ? (
              <span className="text-danger">{error}</span>
            ) : (
              <>
                <span className="font-medium text-ink">{branch}</span> is{' '}
                {behind} {behind === 1 ? 'commit' : 'commits'} behind
                {age && <span className="text-muted-soft"> · {age}</span>}
                {blockedNote ? (
                  <span className="text-attention"> · {blockedNote}</span>
                ) : (
                  autoPullNote && (
                    <span className="text-muted-soft"> · {autoPullNote}</span>
                  )
                )}
              </>
            )}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {!autoPull && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    disabled={pulling}
                    onClick={enableAutoPull}
                    className={TAB_ACTION}
                  >
                    <RefreshCwIcon size={11} />
                    <span>Enable auto-pull</span>
                  </button>
                }
              />
              <TooltipContent>
                Automatically fast-forward {branch} when the checkout is clean
                and idle
              </TooltipContent>
            </Tooltip>
          )}

          {blocked ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  // A disabled button gets no pointer events, so the tooltip hangs on a wrapper.
                  <span className="inline-flex">
                    <button
                      type="button"
                      disabled
                      className={cn(TAB_ACTION, TAB_ACTION_PRIMARY)}
                    >
                      Pull
                    </button>
                  </span>
                }
              />
              <TooltipContent>
                {integration
                  ? `Finish or abort the ${integration} first`
                  : 'Resolve the conflicts first'}
              </TooltipContent>
            </Tooltip>
          ) : (
            <button
              type="button"
              disabled={pulling}
              onClick={() => void pull()}
              className={cn(TAB_ACTION, TAB_ACTION_PRIMARY)}
            >
              {pulling ? 'Pulling…' : 'Pull'}
            </button>
          )}

          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label="Snooze for 48 hours"
                  onClick={() => {
                    setErrorState(null);
                    setSnoozes(snoozeKey(key));
                  }}
                  className={cn(TAB_ACTION, 'px-1 text-muted-soft')}
                >
                  <XIcon size={12} />
                </button>
              }
            />
            <TooltipContent>Snooze for 48 hours</TooltipContent>
          </Tooltip>
        </div>
      </div>
    </ComposerTab>
  );
}
