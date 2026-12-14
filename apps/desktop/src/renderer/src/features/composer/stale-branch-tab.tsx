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
import {cn} from '@/lib/utils';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const SNOOZE_MS = 48 * HOUR_MS;
const SNOOZE_STORAGE_KEY = 'n8n-loop:stale-branch-snooze';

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

/**
 * Shown above the composer when Local is on the repository's default branch and behind `origin/<default>`.
 * Runs a throttled read-only fetch on mount and window focus (and fast-forwards when auto-pull is on, clean and idle).
 */
export function StaleBranchTab({
  projectId,
  placement,
  status,
  autoPull,
  onAutoPull,
  onRefresh,
}: {
  projectId: string | null;
  placement: Placement;
  status: Pick<WorktreeStatus, 'branch' | 'defaultBranch' | 'current'> | null;
  autoPull: boolean;
  onAutoPull: (on: boolean) => Promise<void>;
  onRefresh?: () => void;
}) {
  const key = projectId ? `${placement}:${projectId}` : null;
  const [pullingKey, setPullingKey] = useState<string | null>(null);
  const [doneKey, setDoneKey] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{
    key: string;
    message: string;
  } | null>(null);

  const [snoozes, setSnoozes] = useState<Record<string, number>>(readSnoozes);

  const refreshRef = useRef(onRefresh);
  useLayoutEffect(() => {
    refreshRef.current = onRefresh;
  });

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

  if (!projectId || !key || !branch) return null;
  if (key in snoozes) return null;

  const pulling = pullingKey === key;
  const done = doneKey === key;
  const error = errorState?.key === key ? errorState.message : null;
  if (behind <= 0 && !done && !error) return null;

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

      setDoneKey(key);
      setTimeout(() => {
        setDoneKey(curr => (curr === key ? null : curr));
      }, 1800);
    } catch (err) {
      setErrorState({
        key,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPullingKey(curr => (curr === key ? null : curr));
    }
  };

  if (done) {
    return (
      <ComposerTab>
        <div className="flex min-h-8 items-center gap-1.5 py-1 pr-2 pl-4 text-muted-ink">
          <CheckIcon size={12} className="shrink-0 text-ink" />
          <span className="truncate">
            <span className="font-medium text-ink">{branch}</span> is up to date
            with origin/{branch}.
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
              </>
            )}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  disabled={pulling}
                  onClick={() => {
                    const next = !autoPull;
                    void onAutoPull(next)
                      .then(() => {
                        if (next) void pull();
                      })
                      .catch(err => {
                        setErrorState({
                          key,
                          message:
                            err instanceof Error ? err.message : String(err),
                        });
                      });
                  }}
                  className={cn(
                    TAB_ACTION,
                    autoPull && 'bg-floor-hover text-ink',
                  )}
                >
                  <RefreshCwIcon size={11} />
                  <span>{autoPull ? 'Auto-pull on' : 'Auto-pull'}</span>
                </button>
              }
            />
            <TooltipContent>
              Automatically fast-forward {branch} when the checkout is clean and
              idle
            </TooltipContent>
          </Tooltip>

          <button
            type="button"
            disabled={pulling}
            onClick={() => void pull()}
            className={cn(TAB_ACTION, TAB_ACTION_PRIMARY)}
          >
            {pulling ? 'Pulling…' : 'Pull'}
          </button>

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
