import type {AppProposal, ThreadPlace} from '@n8n-loop/protocol';
import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {
  CloudIcon,
  GitBranchIcon,
  GitForkIcon,
  MessageSquareIcon,
} from 'lucide-react';
import {type ReactNode, useContext} from 'react';

import {
  CheckIcon,
  ChevronRightIcon,
  SpinnerIcon,
  XIcon,
} from '@/components/icons';
import {NEED_DOT} from '@/features/sidebar/thread-needs';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

import {ThreadsContext} from './threads-context';

type ThreadProposal = Extract<AppProposal, {domain: 'thread'}>;

/** What a row's mark shows: work going on, a thread waiting on the user, done, or cut off. */
export type RunState = 'running' | 'waiting' | 'done' | 'stopped';

/**
 * The subagent card's frame (see AgentsCard), for something this thread set going elsewhere: a header line saying what
 * and how it's doing, then a panel with its row.
 */
export function RunCard({
  icon,
  label,
  progress,
  chip,
  children,
}: {
  icon: ReactNode;
  label: string;
  progress?: string;
  /** A quiet pill at the end of the header, e.g. the project. */
  chip?: string;
  children: ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-[16px] border border-hairline bg-surface-card">
      <div className="flex items-center gap-2 px-4 pt-2.5 pb-2 type-small font-medium text-ink">
        <span className="flex text-muted-ink">{icon}</span>
        {label}
        {progress && (
          <span className="type-caption font-normal text-muted-ink">
            · {progress}
          </span>
        )}
        {chip && (
          <span className="ml-auto inline-flex h-5 max-w-[180px] items-center truncate rounded-full border border-hairline-soft bg-surface px-2 type-caption font-normal text-muted-ink">
            {chip}
          </span>
        )}
      </div>
      <div className="mx-2 mb-2 overflow-hidden rounded-[12px] border border-hairline-soft bg-surface">
        {children}
      </div>
    </div>
  );
}

/** The subagent row's round mark; a thread waiting on the user gets the sidebar's attention dot in it. */
export function RunMark({state}: {state: RunState}) {
  return (
    <span
      className={cn(
        'mt-px inline-flex size-5 shrink-0 items-center justify-center rounded-full',
        state === 'stopped'
          ? 'bg-warning-soft text-warning-ink'
          : 'bg-surface-card text-muted-ink',
      )}
    >
      {state === 'running' ? (
        <SpinnerIcon size={12} />
      ) : state === 'waiting' ? (
        <span className={NEED_DOT.waiting} />
      ) : state === 'stopped' ? (
        <XIcon size={12} />
      ) : (
        <CheckIcon size={12} />
      )}
    </span>
  );
}

/** Where a thread works, for its icon: a worktree, the main checkout's branch, or its cloud machine. */
export type PlaceKind = 'worktree' | 'branch' | 'cloud';

/** The icons the titlebar and sidebar use for each kind of place. */
const PLACE_ICON = {
  worktree: GitForkIcon,
  branch: GitBranchIcon,
  cloud: CloudIcon,
} as const;

/** A branch, as the row's last line: monospace, with what it was made from. */
export function BranchLine({
  branch,
  kind,
  note,
}: {
  branch: string;
  kind: PlaceKind;
  note?: string;
}) {
  const Icon = PLACE_ICON[kind];

  return (
    <span className="flex min-w-0 items-center gap-1 type-caption text-muted-soft">
      <Icon size={11} className="shrink-0" />
      <span className="min-w-0 truncate font-mono text-[11.5px]">{branch}</span>
      {note && <span className="shrink-0">· {note}</span>}
    </span>
  );
}

/** The header's words for the threads, as the subagent card's "· 1 running, 2 done", in this order. */
const PROGRESS: [RunState, string][] = [
  ['running', 'running'],
  ['waiting', 'needs approval'],
  ['done', 'done'],
  ['stopped', 'stopped'],
];

/** A thread this one started: its proposal, as approved, and whether its tool call is still starting it. */
export interface Started {
  proposal: ThreadProposal;
  starting?: boolean;
}

function stateOf(thread: ThreadSummary | undefined): RunState {
  if (thread?.status === 'running') return 'running';
  if (thread?.status === 'waiting') return 'waiting';
  if (thread?.interrupted) return 'stopped';

  return 'done';
}

function chosenPlace(p: ThreadProposal): ThreadPlace | undefined {
  return p.places.find(
    x =>
      x.projectId === p.projectId &&
      x.worktreeId === p.worktreeId &&
      x.placement === p.placement,
  );
}

function projectOf(p: ThreadProposal): string | undefined {
  return (
    chosenPlace(p)?.projectName ??
    p.places.find(x => x.projectId === p.projectId)?.projectName
  );
}

/**
 * Threads this one started, together in one card as the subagent card holds subagents started together: a row each,
 * following the thread live from the sidebar's threads. The project is named once in the header when they share one,
 * else on each row.
 */
export function StartedThreadsCard({
  started,
  chat,
}: {
  started: readonly Started[];
  /** In a bot's conversation: each thread a small card among its bubbles, "Messaged <title>", not a run card. */
  chat?: boolean;
}) {
  const threads = useContext(ThreadsContext);
  const rows = started.map(s => {
    const thread = threads.find(t => t.id === s.proposal.threadId);

    return {
      ...s,
      thread,
      state: (s.starting ? 'running' : stateOf(thread)) as RunState,
    };
  });

  const progress = PROGRESS.flatMap(([state, word]) => {
    const n = rows.filter(r => r.state === state).length;

    if (!n) return [];

    return [rows.length === 1 ? word : `${n} ${word}`];
  }).join(', ');

  if (chat)
    return (
      <>
        {rows.map(r => (
          <MessagedRow
            key={r.proposal.threadId}
            proposal={r.proposal}
            thread={r.thread}
            state={r.state}
            starting={r.starting}
          />
        ))}
      </>
    );

  const projects = new Set(rows.map(r => projectOf(r.proposal)));
  const shared = projects.size === 1 ? [...projects][0] : undefined;

  return (
    <RunCard
      icon={<MessageSquareIcon size={14} />}
      label={rows.length === 1 ? 'Thread' : 'Threads'}
      progress={progress}
      chip={shared}
    >
      <ul>
        {rows.map(r => (
          <li
            key={r.proposal.threadId}
            className="[&+&]:border-t [&+&]:border-hairline-soft"
          >
            <StartedRow
              proposal={r.proposal}
              thread={r.thread}
              state={r.state}
              starting={r.starting}
              project={shared ? undefined : projectOf(r.proposal)}
            />
          </li>
        ))}
      </ul>
    </RunCard>
  );
}

/** One started thread: how it's doing, and where it works. A click opens it. */
function StartedRow({
  proposal,
  thread,
  state,
  starting,
  project,
}: {
  proposal: ThreadProposal;
  thread: ThreadSummary | undefined;
  state: RunState;
  starting?: boolean;
  /** Named on the row when the card's threads are in different projects. */
  project?: string;
}) {
  const chosen = chosenPlace(proposal);

  // Like a subagent row: a line under the title only for live work, or what it needs.
  const subtitle = starting ? (
    <span className="truncate animate-thinking">Starting…</span>
  ) : state === 'running' ? (
    <span className="truncate animate-thinking">Working…</span>
  ) : state === 'waiting' ? (
    <span className="truncate text-ink">Needs approval</span>
  ) : state === 'stopped' ? (
    <span className="truncate text-warning-ink">
      Interrupted when n8n Loop closed
    </span>
  ) : null;

  return (
    <button
      type="button"
      disabled={starting || !thread}
      onClick={() => void host.openThread(proposal.threadId)}
      className="group flex w-full cursor-pointer items-start gap-2.5 px-3 py-2.5 text-left transition-[background-color] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover disabled:cursor-default disabled:hover:bg-transparent"
    >
      <RunMark state={state} />
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate type-small font-medium text-ink">
            {thread?.title ?? proposal.title}
          </span>
          {project && (
            <span className="shrink-0 type-caption text-muted-soft">
              {project}
            </span>
          )}
        </span>
        {subtitle && (
          <span className="flex min-w-0 type-caption text-muted-ink">
            {subtitle}
          </span>
        )}
        {proposal.newWorktree ? (
          <BranchLine
            branch={proposal.newWorktree.branch}
            kind="worktree"
            note={`new worktree from ${proposal.newWorktree.base}`}
          />
        ) : (
          chosen && (
            <BranchLine
              branch={placeName(chosen)}
              kind={
                chosen.placement === 'cloud'
                  ? 'cloud'
                  : chosen.worktreeId
                    ? 'worktree'
                    : 'branch'
              }
            />
          )
        )}
      </span>
      {thread && !starting && (
        <ChevronRightIcon
          size={14}
          className="mt-[3px] shrink-0 text-muted-ink transition-colors duration-(--duration-fast) group-hover:text-ink"
        />
      )}
    </button>
  );
}

/** A thread a bot handed work to, among its bubbles: who it messaged and how that's going. A click opens it. */
function MessagedRow({
  proposal,
  thread,
  state,
  starting,
}: {
  proposal: ThreadProposal;
  thread: ThreadSummary | undefined;
  state: RunState;
  starting?: boolean;
}) {
  const how = starting
    ? 'Starting'
    : state === 'running'
      ? 'Working on it'
      : state === 'waiting'
        ? 'Needs approval'
        : state === 'stopped'
          ? 'Interrupted'
          : 'Done';

  return (
    <button
      type="button"
      disabled={starting || !thread}
      onClick={() => void host.openThread(proposal.threadId)}
      className="group flex max-w-[80%] min-w-0 cursor-pointer items-center gap-2.5 self-start rounded-[20px] rounded-bl-[6px] border border-hairline px-3.5 py-2 text-left transition-[background-color] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover disabled:cursor-default disabled:hover:bg-transparent"
    >
      <MessageSquareIcon size={14} className="shrink-0 text-muted-ink" />
      <span className="flex min-w-0 flex-col">
        <span className="truncate type-small text-ink">
          <span className="text-muted-ink">Messaged </span>
          {thread?.title ?? proposal.title}
        </span>
        <span
          className={cn(
            'type-caption',
            state === 'waiting'
              ? 'text-ink'
              : state === 'stopped'
                ? 'text-warning-ink'
                : 'text-muted-soft',
            (starting || state === 'running') && 'animate-thinking',
          )}
        >
          {how}
        </span>
      </span>
      {thread && !starting && (
        <ChevronRightIcon
          size={14}
          className="shrink-0 text-muted-ink transition-colors duration-(--duration-fast) group-hover:text-ink"
        />
      )}
    </button>
  );
}

/** A place's name, with "cloud" when it's on the project's cloud machine. */
function placeName(p: ThreadPlace): string {
  return p.placement === 'cloud' ? `${p.name} (cloud)` : p.name;
}
