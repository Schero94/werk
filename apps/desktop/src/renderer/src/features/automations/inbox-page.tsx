import type {ModelSummary} from '@n8n-loop/protocol';
import {
  type RunDigest,
  runDigest,
} from '@n8n-loop/protocol/host-api/automations';
import type {Project, ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {
  ArchiveIcon,
  CalendarClockIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleStopIcon,
  ClockIcon,
  MessageCircleQuestionIcon,
  MessageSquareIcon,
  type LucideIcon,
  SparklesIcon,
} from 'lucide-react';
import {useEffect, useState} from 'react';

import {ChipSelect} from '@/components/chip-select';
import {EmptyState} from '@/components/empty-state';
import {BrainIcon} from '@/components/icons';
import {ItemIcon} from '@/components/item-row';
import {Markdown} from '@/components/markdown';
import {StatusDot} from '@/components/status-dot';
import {Button} from '@/components/ui/button';
import {
  Composer,
  type PendingAttachment,
  toAttachmentInputs,
  useAttachments,
} from '@/features/composer';
import {type MemoryData, MemorySuggestions} from '@/features/memory';
import {ProjectGlyph} from '@/features/projects';
import {
  SidebarLabel,
  SidebarMeta,
  SidebarSection,
  ThreadStatusMark,
} from '@/features/sidebar';
import {
  ApprovalCard,
  type Answer,
  emptyTranscript,
  type Item,
  ProposalCard,
  QuestionCard,
  reduce,
} from '@/features/transcript';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {notify} from '@/lib/notify';
import {cn} from '@/lib/utils';

import type {InboxItem} from './inbox-items';
import {Meta, ProjectMeta, ServerStack} from './parts';
import {
  dayGroup,
  duration,
  modelName,
  RUN_STATE,
  shortWhen,
  when,
} from './run-format';

type Filter = 'all' | 'unread' | 'waiting';

const FILTERS: {value: Filter; label: string}[] = [
  {value: 'all', label: 'All'},
  {value: 'unread', label: 'Unread'},
  {value: 'waiting', label: 'Needs you'},
];

/**
 * Automation results, threads waiting for you and memory suggestions, newest first, with a reading pane: read, approve
 * and reply without opening each thread.
 */
export function InboxPage({
  items,
  projects,
  models,
  defaultModelId,
  memory,
  threads,
  selected,
  onSelect,
  onOpenAutomation,
  onOpenThread,
  onOpenMemory,
}: {
  items: InboxItem[];
  projects: readonly Project[];
  models: readonly ModelSummary[];
  defaultModelId: string | null;
  /** Long-term memory: its suggestions are listed in the reading pane of their one entry. */
  memory: MemoryData;
  /** To name the thread a suggestion came from. */
  threads: readonly ThreadSummary[];
  onOpenMemory: () => void;
  /** The entry open in the reading pane, by its id. */
  selected: string | null;
  onSelect: (id: string | null) => void;
  onOpenAutomation: (id: string) => void;
  onOpenThread: (threadId: string) => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const shown = items.filter(
    i =>
      filter === 'all' ||
      (filter === 'unread' ? i.unread : i.state === 'waiting'),
  );

  const groups = (['Today', 'Yesterday', 'Earlier'] as const)
    .map(label => ({
      label,
      items: shown.filter(i => dayGroup(i.at) === label),
    }))
    .filter(g => g.items.length > 0);

  const open = items.find(i => i.id === selected);
  const projectOf = (id: string) => projects.find(p => p.id === id);

  // Opening a result reads it, like opening a thread.
  const openThreadId = open?.thread?.id;
  const openUnread = open?.thread?.unread;
  useEffect(() => {
    if (openThreadId && openUnread)
      void host.markThreadsRead([openThreadId], true);
  }, [openThreadId, openUnread]);

  const markAllRead = () => {
    const ids = items.flatMap(i => (i.thread?.unread ? [i.thread.id] : []));

    if (ids.length) void host.markThreadsRead(ids, true);
  };

  const archive = (item: InboxItem) => {
    if (!item.thread) return;
    void host.archiveThreads([item.thread.id], true);
    const rest = shown.filter(i => i.id !== item.id);
    const at = shown.findIndex(i => i.id === item.id);
    onSelect(rest[Math.min(at, rest.length - 1)]?.id ?? null);
  };

  return (
    <div className="flex h-full min-h-0">
      {/* The list: newest first, unread in bold with a dot, anything waiting for you flagged. */}
      <div className="flex w-[340px] shrink-0 flex-col border-r border-hairline-soft">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-hairline-soft px-4">
          <h1 className="type-body-strong text-ink">Inbox</h1>
          <span className="flex-1" />
          <ChipSelect
            label={FILTERS.find(f => f.value === filter)!.label}
            value={filter}
            onValueChange={v => setFilter(v as Filter)}
            options={FILTERS}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            title="Mark all as read"
            aria-label="Mark all as read"
            onClick={markAllRead}
          >
            <CheckIcon size={14} />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
          {groups.length === 0 && (
            <EmptyState
              title={
                items.length === 0 ? 'Nothing here yet' : "You're all caught up"
              }
              detail="Automation results land here as runs finish, and threads that need you as they ask."
            />
          )}
          {groups.map(g => (
            <div key={g.label}>
              <SidebarSection className="px-2.5">{g.label}</SidebarSection>
              {/* A small gap, so tinted rows next to each other don't run together. */}
              <div className="flex flex-col gap-0.5">
                {g.items.map(item => {
                  const {id, title, state, unread} = item;
                  const active = id === selected;
                  const p = projectOf(item.projectId);

                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onSelect(id)}
                      title={p ? `${title} · ${p.name}` : title}
                      className={cn(
                        'flex w-full cursor-pointer items-center gap-2.5 rounded-(--radius-sm) px-2 py-1.5 text-left transition-[background-color] duration-(--duration-fast) ease-(--ease-out)',
                        // As in the sidebar, only the open row is tinted; unread shows in the bold title and dot. The list
                        // sits on the page surface, where surface-card barely shows on dark themes.
                        active ? 'bg-ink/10' : 'hover:bg-ink/7',
                      )}
                    >
                      {/* The project's glyph, as the sidebar shows it. */}
                      <span className="flex size-5 shrink-0 items-center justify-center text-muted-ink">
                        {item.kind === 'memory' ? (
                          <BrainIcon size={14} />
                        ) : p ? (
                          <ProjectGlyph icon={p.icon} size={14} />
                        ) : item.kind === 'run' ? (
                          <CalendarClockIcon size={13} />
                        ) : (
                          <MessageSquareIcon size={13} />
                        )}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="flex items-center gap-2">
                          <SidebarLabel
                            className={cn(
                              'type-small',
                              unread
                                ? 'font-semibold text-ink'
                                : 'font-medium text-body-strong',
                            )}
                          >
                            {title}
                          </SidebarLabel>
                          {unread && state !== 'waiting' && (
                            <ThreadStatusMark
                              thread={
                                {status: 'idle', unread: true} as ThreadSummary
                              }
                            />
                          )}
                          <SidebarMeta>{shortWhen(item.at)}</SidebarMeta>
                        </span>
                        <span className="flex min-w-0 items-center gap-1.5 type-caption">
                          <StateMark item={item} />
                          <span
                            className={cn(
                              'min-w-0 truncate',
                              unread ? 'text-body-strong' : 'text-muted-ink',
                            )}
                          >
                            {item.line}
                          </span>
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* The reading pane: the run's answer, without opening the whole thread. */}
      <div className="min-w-0 flex-1 overflow-y-auto">
        {!open ? (
          <div className="flex h-full items-center justify-center">
            <EmptyState
              className="w-auto"
              title="Nothing open"
              detail="Pick a result to read it."
            />
          </div>
        ) : open.kind === 'memory' ? (
          <MemoryPane
            item={open}
            memory={memory}
            threads={threads}
            onOpenThread={onOpenThread}
            onOpenMemory={onOpenMemory}
          />
        ) : (
          <ReadingPane
            key={open.id}
            item={open}
            project={projectOf(open.projectId)}
            model={
              open.kind === 'run'
                ? modelName(models, open.automation.modelId, defaultModelId)
                : null
            }
            onOpenAutomation={onOpenAutomation}
            onOpenThread={onOpenThread}
            onArchive={() => archive(open)}
          />
        )}
      </div>
    </div>
  );
}

/** How an entry ended, as a small coloured icon before its line: done, needs you, stopped, cut off or failed. */
function StateMark({item}: {item: InboxItem}) {
  const key =
    item.state === 'failed' && item.interrupted ? 'cutOff' : item.state;

  const {Icon, tone, label} = STATE_MARKS[key] ?? FAILED;

  return (
    <span
      className={cn('flex shrink-0', tone)}
      title={label}
      aria-label={label}
    >
      <Icon size={12} />
    </span>
  );
}

interface Mark {
  Icon: LucideIcon;
  tone: string;
  label: string;
}

const FAILED: Mark = {
  Icon: CircleAlertIcon,
  tone: 'text-danger',
  label: 'Failed',
};

/** Running and skipped runs never reach the Inbox, so they have no mark. */
const STATE_MARKS: Partial<Record<InboxItem['state'] | 'cutOff', Mark>> = {
  done: {
    Icon: CircleCheckIcon,
    tone: 'text-emerald-700 dark:text-emerald-400',
    label: 'Done',
  },
  waiting: {
    Icon: MessageCircleQuestionIcon,
    tone: 'text-amber-700 dark:text-amber-400',
    label: 'Needs you',
  },
  stopped: {Icon: CircleStopIcon, tone: 'text-muted-ink', label: 'Stopped'},
  cutOff: {
    Icon: CircleAlertIcon,
    tone: 'text-amber-700 dark:text-amber-400',
    label: 'Cut off',
  },
  failed: FAILED,
};

/** A run's thread, read from its events: its latest answer and anything it's waiting on. */
function useRunThread(thread: ThreadSummary | undefined) {
  const [state, setState] = useState<{
    digest: RunDigest;
    pending: Extract<Item, {kind: 'approval'}>[];
  } | null>(null);

  const id = thread?.id;
  // Read again whenever the thread moves on: a finished turn, an approval, a reply.
  const version = thread ? `${thread.updatedAt}:${thread.status}` : '';

  useEffect(() => {
    if (!id) return;
    let live = true;

    void host
      .threadEventsSince(id, -1)
      .then(({events}) => {
        if (!live) return;
        const transcript = reduce(emptyTranscript, {type: 'load', events});

        setState({
          digest: runDigest(events),
          pending: transcript.items.filter(
            (i): i is Extract<Item, {kind: 'approval'}> =>
              i.kind === 'approval' && i.status === 'pending',
          ),
        });
      })
      .catch((err: unknown) => console.error(err));

    return () => {
      live = false;
    };
  }, [id, version]);

  return state;
}

/** Every memory suggestion in one place: keep, reword or dismiss each, or accept them all. */
function MemoryPane({
  item,
  memory,
  threads,
  onOpenThread,
  onOpenMemory,
}: {
  item: Extract<InboxItem, {kind: 'memory'}>;
  memory: MemoryData;
  threads: readonly ThreadSummary[];
  onOpenThread: (threadId: string) => void;
  onOpenMemory: () => void;
}) {
  return (
    <div className="mx-auto flex max-w-[680px] animate-[rise-in_250ms_var(--ease-out)] flex-col gap-6 px-8 pt-8 pb-10">
      <div className="flex items-start gap-3">
        <ItemIcon>
          <BrainIcon size={16} />
        </ItemIcon>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <button
            type="button"
            onClick={onOpenMemory}
            className="cursor-pointer self-start type-body-strong text-ink hover:underline"
          >
            {item.title}
          </button>
          <span className="flex items-center gap-2 type-caption text-muted-ink">
            <StatusDot tone={RUN_STATE.waiting.tone} />
            {item.line} · {when(item.at)}
          </span>
        </div>
        <Button variant="outline" size="sm" onClick={onOpenMemory}>
          <BrainIcon size={13} />
          Open Memory
        </Button>
      </div>
      <MemorySuggestions
        data={memory}
        threads={threads}
        onOpenThread={onOpenThread}
      />
    </div>
  );
}

function ReadingPane({
  item,
  project,
  model,
  onOpenAutomation,
  onOpenThread,
  onArchive,
}: {
  item: Exclude<InboxItem, {kind: 'memory'}>;
  project: Project | undefined;
  /** The automation's model; a thread of the user's own shows its own in the thread. */
  model: string | null;
  onOpenAutomation: (id: string) => void;
  onOpenThread: (threadId: string) => void;
  onArchive: () => void;
}) {
  const {thread, state} = item;
  const run = item.kind === 'run' ? item.run : null;
  const read = useRunThread(thread);
  const answerText =
    read?.digest.answer ||
    run?.error ||
    read?.digest.error ||
    (thread ? '' : 'This run couldn’t start.');

  const answer: Answer = async (
    requestId,
    approved,
    note,
    revised,
    remember,
  ) => {
    if (!thread) return;

    try {
      await host.sendToThread(thread.id, {
        type: 'approval.respond',
        requestId,
        decision: approved ? 'approve' : 'reject',
        note,
        revised,
        ...(approved && remember?.length ? {remember} : {}),
      });

      const kind = read?.pending.find(p => p.id === requestId)?.action.kind;
      notify(
        kind === 'question'
          ? approved
            ? 'Answered · it carried on'
            : 'Skipped'
          : approved
            ? 'Approved · it carried on'
            : 'Denied',
      );
    } catch (err) {
      notify(ipcErrorMessage(err), 'error');
    }
  };

  const tookMs =
    read?.digest.durationMs ??
    (run?.finishedAt ? run.finishedAt - run.startedAt : null);

  // A thread of the user's own that's flagged as failed was cut off when the app closed.
  const label =
    item.kind === 'thread' && state === 'failed'
      ? 'Interrupted'
      : RUN_STATE[state].label;

  const open =
    item.kind === 'run'
      ? () => onOpenAutomation(item.automation.id)
      : () => onOpenThread(item.thread.id);

  return (
    <div className="mx-auto flex max-w-[680px] animate-[rise-in_250ms_var(--ease-out)] flex-col gap-6 px-8 pt-8 pb-10">
      <div className="flex items-start gap-3">
        <ItemIcon>
          {item.kind === 'run' ? (
            <CalendarClockIcon size={16} />
          ) : (
            <MessageSquareIcon size={16} />
          )}
        </ItemIcon>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <button
            type="button"
            onClick={open}
            className="cursor-pointer self-start type-body-strong text-ink hover:underline"
          >
            {item.title}
          </button>
          <span className="flex items-center gap-2 type-caption text-muted-ink">
            <StatusDot tone={RUN_STATE[state].tone} />
            {label} · {when(item.at)}
            {run?.caughtUp && ' · caught up after n8n Loop opened'}
          </span>
        </div>
        {thread && (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => onOpenThread(thread.id)}
            >
              <MessageSquareIcon size={13} />
              Open thread
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              title="Archive"
              aria-label="Archive"
              onClick={onArchive}
            >
              <ArchiveIcon size={14} />
            </Button>
          </>
        )}
      </div>

      {/* The transcript's own cards, so answering here is the same as in the thread: approvals, questions and proposals. */}
      {read?.pending.map(p =>
        p.action.kind === 'question' ? (
          <QuestionCard key={p.id} item={p} onAnswer={answer} />
        ) : p.action.kind === 'app' ? (
          <ProposalCard key={p.id} item={p} onAnswer={answer} />
        ) : (
          <ApprovalCard key={p.id} item={p} onAnswer={answer} />
        ),
      )}

      {answerText ? (
        <div className="type-body text-body-strong">
          <Markdown text={answerText} />
        </div>
      ) : (
        read && <p className="type-small text-muted-ink">No answer yet.</p>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-hairline-soft pt-4">
        {model && <Meta icon={<SparklesIcon size={12} />}>{model}</Meta>}
        <ProjectMeta project={project} />
        {tookMs !== null && (
          <Meta icon={<ClockIcon size={12} />}>{duration(tookMs)}</Meta>
        )}
        <span className="flex-1" />
        {item.kind === 'run' && (
          <ServerStack names={item.automation.mcpServers} />
        )}
      </div>

      {thread && state !== 'waiting' && (
        <ReplyBox threadId={thread.id} onSent={() => onOpenThread(thread.id)} />
      )}
    </div>
  );
}

/** The thread composer, for replying to a run without opening it first; sending continues the run's thread. */
function ReplyBox({threadId, onSent}: {threadId: string; onSent: () => void}) {
  const draftKey = `inbox:${threadId}`;
  const attachments = useAttachments(draftKey);

  const send = async (text: string, files: PendingAttachment[]) => {
    try {
      await host.messageThread(threadId, {
        text,
        attachments: await toAttachmentInputs(files),
      });

      onSent();
    } catch (err) {
      notify(ipcErrorMessage(err), 'error');
    }
  };

  return (
    <Composer
      draftKey={draftKey}
      focusOnMount={false}
      disabled={false}
      running={false}
      docked={false}
      attachments={attachments}
      onSend={(text, files) => void send(text, files)}
      onStop={() => {}}
    />
  );
}
