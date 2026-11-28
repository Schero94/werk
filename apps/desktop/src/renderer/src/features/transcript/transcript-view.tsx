import type {
  Attachment,
  MemoryLearned,
  RecalledEntry,
} from '@n8n-loop/protocol';
import {stripHandoff} from '@n8n-loop/protocol/host-api/bots';
import {attachmentUrl, fileView} from '@n8n-loop/protocol/host-api/preview';
import type {ModelPricing} from '@n8n-loop/protocol/host-api/types';
import {SHOW_VIEW} from '@n8n-loop/protocol/host-api/views';
import {
  BotIcon,
  CalendarClockIcon,
  GaugeIcon,
  HistoryIcon,
  SquareIcon,
  ZapIcon,
} from 'lucide-react';
import {
  createContext,
  memo,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {ReactNode} from 'react';

import {
  AttachmentChip,
  type AttachmentView,
  ImageViewer,
} from '@/components/attachment-chip';
import {BOT_GUTTER, BOT_ROW, COLUMN_GUTTER} from '@/components/bot-row';
import {CostTag} from '@/components/cost-tag';
import {BrainIcon, ChevronRightIcon, ForkIcon} from '@/components/icons';
import {Markdown} from '@/components/markdown';
import {Mascot} from '@/components/mascot';
import {Button} from '@/components/ui/button';
import {Dialog} from '@/components/ui/dialog';
import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {ArtifactCard} from '@/features/artifacts';
import {StartedThreadsCard} from '@/features/threads/started-card';
import {ViewCard} from '@/features/views/view-card';
import {parseCommentsMessage} from '@/lib/comments-message';
import {totalCost} from '@/lib/cost';
import {host, local, previewSrc} from '@/lib/host';
import {parseReviewMessage} from '@/lib/review-message';
import {cn} from '@/lib/utils';
import {
  markWorkingWordsHintSeen,
  useWorkingWords,
  useWorkingWordsHintSeen,
} from '@/lib/working-words';

import {ActivityGroup, Dot} from './activity-group';
import {AgentsCard} from './agent-row';
import {ApprovalCard} from './approval-card';
import {AskedBotRow, AskedBotsWaiting, BotName, PeerMessage} from './bot-peers';
import {type BotPeer, BotPeersContext} from './bot-peers-context';
import {botSteps, groupBotItems} from './bot-turns';
import {CommentsMessageCard} from './comments-message';
import {type CommitOutcome, commitOutcomes} from './commit-outcomes';
import {CommitRequestCard} from './commit-request';
import {
  type Expanded,
  ExpandedContext,
  expandedFor,
  newExpanded,
  setWorked,
  workedOpen,
} from './expanded';
import {
  formatDuration,
  type GroupCache,
  type Grouped,
  groupItems,
  groupItemsCached,
} from './group-items';
import {jobIndex, JobIndexContext, sameJobIndex} from './job-refs';
import {KeyErrorCard} from './key-error-card';
import {type KeyFix, KeyFixContext} from './key-fix';
import {LiveProposals, liveProposalIds} from './live-proposals';
import {MemoryMarks} from './memory-marks';
import {learnedByTurn} from './memory-turns';
import {ProposalCard} from './proposal-card';
import {QuestionCard} from './question-card';
import {ReviewMessageCard} from './review-message';
import {startedThreadIds} from './started-thread-ids';
import {StartedThreadsWaiting} from './started-waiting';
import {ThreadMessage} from './thread-message';
import {ThreadReportCard} from './thread-report-card';
import {TranscriptNotice} from './transcript-notice';
import {type Answer, awaitingUser, type Item} from './transcript-reducer';
import {useLearned} from './use-learned';
import {UserMessageText} from './user-message-text';

/** What the working row says while the agent runs, rotated so a long turn feels alive. */
const WORKING_LINES = [
  'Pinning data…',
  'Merging branches…',
  'Bribing the IF…',
  'Flipping Switches…',
  'Poking the Webhook…',
  'Nudging the Trigger…',
  'Looping items…',
  'Splitting Out…',
  'Mowing Fields…',
  'Whispering $json…',
  'Code node cooking…',
  'HTTP-ing…',
  'Wait-ing…',
  'Calling backup…',
  'Jiggling creds…',
  'Sticky-noting…',
  'Hyping the Agent…',
  'Webhook-ing back…',
  'Dodging errors…',
  'No-Op-ing…',
];

const WORKING_INTERVAL_MS = 4000;

/**
 * In a bot's conversation, the user's messages in a row sit as close as the bot's bubbles do (the column's gap), not
 * with each one's `my-2` added on both sides: next to each other in a turn, across turns, and the ones sent while it
 * works.
 */
const STACK_USER_BUBBLES = cn(
  '[&_[data-user-bubble]+[data-user-bubble]]:-mt-2',
  '[&>:has(>[data-user-bubble]:last-child)+*>[data-user-bubble]:first-child]:-mt-2',
  '[&>:has(>[data-user-bubble]:last-child)+[data-user-bubble]]:-mt-2',
);

/**
 * A working line: "Thinking…" in plain mode, otherwise an n8n pun that starts at random and moves to another every
 * few seconds.
 */
function WorkingLabel() {
  const words = useWorkingWords();
  const [index, setIndex] = useState(() =>
    Math.floor(Math.random() * WORKING_LINES.length),
  );

  useEffect(() => {
    if (words === 'plain') return;
    const id = setInterval(() => {
      setIndex(
        i =>
          (i + 1 + Math.floor(Math.random() * (WORKING_LINES.length - 1))) %
          WORKING_LINES.length,
      );
    }, WORKING_INTERVAL_MS);

    return () => clearInterval(id);
  }, [words]);

  return (
    <span className="animate-thinking">
      {words === 'plain' ? 'Thinking…' : WORKING_LINES[index]}
    </span>
  );
}

/** Once ever, next to the n8n puns: a way to switch them off in settings, or to keep them and never see this again. */
function WorkingWordsHint({onEdit}: {onEdit: () => void}) {
  const seen = useWorkingWordsHintSeen();
  const words = useWorkingWords();

  if (seen || words !== 'playful') return null;

  return (
    <span className="inline-flex items-center gap-0.5">
      <Button
        variant="ghost"
        size="xs"
        className="font-normal text-muted-soft"
        onClick={() => {
          markWorkingWordsHintSeen();
          onEdit();
        }}
      >
        Edit
      </Button>
      <Button
        variant="ghost"
        size="xs"
        className="font-normal text-muted-soft"
        onClick={markWorkingWordsHintSeen}
      >
        Dismiss
      </Button>
    </span>
  );
}

/** "12.3K" for a token count. */
function kilo(n: number): string {
  return n < 1000 ? String(n) : `${Math.round(n / 100) / 10}K`;
}

/** What a memory row says: the agent's context is being, or was, replaced by observations. */
function memoryLabel(item: Extract<Item, {kind: 'memory'}>): {
  text: string;
  hint: string;
} {
  switch (item.phase) {
    case 'observing':
      return item.forced
        ? {
            text: 'Saving memory before continuing…',
            hint: 'Context window is nearly full; the agent goes on once the summary is saved.',
          }
        : {text: 'Saving memory…', hint: 'Summarising in the background.'};

    case 'failed': {
      const retryNote = item.retrying
        ? 'Will try again shortly.'
        : 'Will try again on the next turn, or retry now.';

      return {
        text: 'Memory save failed',
        hint: item.error ? `${item.error}. ${retryNote}` : retryNote,
      };
    }

    case 'resumed':
      return item.limit
        ? {
            text: 'Context refreshed (context full)',
            hint: 'Context window filled up, so the agent continued from a summary. Full history is kept.',
          }
        : {
            text: 'Context refreshed',
            hint: 'Cache expired, so the agent continued from a summary. Full history is kept.',
          };
    default:
      return item.reflected
        ? {
            text: 'Memory condensed',
            hint: 'Memory grew too long, so it was rewritten shorter.',
          }
        : {
            text: 'Memory saved',
            hint: 'Used if you return after the cache expires.',
          };
  }
}

/**
 * A quiet row marking where observational memory changed, or is changing, the agent's context; click for why. Inline,
 * it takes the turn footer's text size and spacing instead of its own.
 */
function MemoryDivider({
  item,
  inline,
  onRetry,
}: {
  item: MemoryItem;
  inline?: boolean;
  onRetry?: () => void;
}) {
  const {text, hint} = memoryLabel(item);
  const size =
    item.tokensAfter === undefined
      ? ''
      : `${item.tokensBefore ? `${kilo(item.tokensBefore)} → ` : ''}${kilo(item.tokensAfter)}`;

  const Icon = item.phase === 'resumed' ? HistoryIcon : BrainIcon;

  return (
    <div
      className={cn(
        'flex items-center gap-1.5 text-muted-soft transition-opacity duration-(--duration-fast) ease-(--ease-out)',
        !inline && 'py-1 type-caption',
        // Hidden until the turn is hovered, like the time; kept while observing, and after a failure.
        item.phase !== 'observing' &&
          item.phase !== 'failed' &&
          'opacity-0 group-hover/turn:opacity-100',
        item.phase === 'failed' && 'text-danger',
      )}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <div
              className={cn(
                'flex items-center gap-1.5',
                item.phase !== 'failed' && 'hover:text-muted-ink',
              )}
            />
          }
        >
          <Icon size={12} className="shrink-0 opacity-70" />
          <span
            className={item.phase === 'observing' ? 'animate-pulse' : undefined}
          >
            {text}
          </span>
          {size && <span className="tabular-nums opacity-70">{size}</span>}
        </TooltipTrigger>
        <TooltipContent>{hint}</TooltipContent>
      </Tooltip>
      {item.phase === 'failed' && onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="cursor-pointer text-muted-ink underline decoration-hairline-strong underline-offset-2 transition-colors duration-(--duration-fast) ease-(--ease-out) hover:text-ink hover:decoration-ink"
        >
          Retry
        </button>
      )}
    </div>
  );
}

/**
 * What a turn's memory events add up to, for its footer: the times the agent continued from memory, the memory's size
 * after the last save, and whether a save is under way. Null when there's nothing worth a chip: saves alone only change
 * what the agent would resume from, which the context page already shows.
 */
function memorySummary(memory: MemoryItem[]): {
  resumes: MemoryItem[];
  /** The memory's size after the save before each resume, by the resume's index. */
  memoryAt: (number | undefined)[];
  memoryNow?: number;
  memoryFirst?: number;
  saves: number;
  observing: boolean;
  /** The latest memory change, when it's a save under way or one that failed: shown even without resumes. */
  pending?: MemoryItem;
} | null {
  const resumes: MemoryItem[] = [];
  const memoryAt: (number | undefined)[] = [];
  let memoryNow: number | undefined;
  let memoryFirst: number | undefined;
  let saves = 0;

  for (const m of memory) {
    if (m.phase === 'observed') {
      saves++;
      memoryFirst ??= m.tokensBefore ?? m.tokensAfter;
      if (m.tokensAfter !== undefined) memoryNow = m.tokensAfter;
    } else if (m.phase === 'resumed') {
      resumes.push(m);
      memoryAt.push(memoryNow);
    }
  }

  const last = memory.at(-1);
  const observing = last?.phase === 'observing';
  const pending =
    last?.phase === 'observing' || last?.phase === 'failed' ? last : undefined;

  if (resumes.length === 0 && !pending) return null;

  return {
    resumes,
    memoryAt,
    memoryNow,
    memoryFirst,
    saves,
    observing,
    ...(pending && {pending}),
  };
}

/**
 * One quiet trigger for a turn's context refreshes: either folded into the latest activity line while the turn runs
 * (`inline` = "refreshed context"), or in the turn footer on hover ("1 refresh" / "N refreshes"). Click opens the log.
 */
function MemoryChip({
  summary,
  onRetry,
  inActivity,
}: {
  summary: NonNullable<ReturnType<typeof memorySummary>>;
  onRetry?: () => void;
  /** Folded into the end of an activity summary line while the turn is running. */
  inActivity?: boolean;
}) {
  const {resumes, memoryAt, memoryNow, memoryFirst, saves, observing, pending} =
    summary;

  // A save under way or failed is shown on its own, so it's seen.
  if (resumes.length === 0 || pending?.phase === 'failed')
    return pending ? (
      <MemoryDivider item={pending} inline onRetry={onRetry} />
    ) : null;

  const allFull = resumes.every(r => r.limit);

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            // Inside an ActivityGroup <summary>, clicking the chip shouldn't also expand or collapse the group.
            onClick={inActivity ? e => e.preventDefault() : undefined}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1.5 text-muted-soft transition-[color,opacity] duration-(--duration-fast) ease-(--ease-out) hover:text-ink data-popup-open:text-ink data-popup-open:opacity-100',
              inActivity
                ? 'underline decoration-hairline-strong decoration-dotted underline-offset-3 hover:decoration-ink'
                : cn(
                    'type-caption',
                    !observing && 'opacity-0 group-hover/turn:opacity-100',
                  ),
            )}
          />
        }
      >
        <span>
          {inActivity
            ? resumes.length === 1
              ? 'refreshed context'
              : `refreshed context ${resumes.length}×`
            : resumes.length === 1
              ? '1 refresh'
              : `${resumes.length} refreshes`}
        </span>
        {observing && (
          <>
            <Dot />
            <span className="animate-pulse">saving…</span>
          </>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80">
        <div className="flex flex-col gap-2">
          <div className="type-small font-medium text-ink">
            {resumes.length === 1
              ? 'Continued from summary once this turn'
              : `Context refreshed ${resumes.length} times this turn`}
          </div>
          <p className="type-caption text-muted-ink">
            {allFull
              ? 'Each time the context window filled up, the agent continued from a summary of earlier work.'
              : 'The agent continued from a summary when the context window filled up or the cache expired.'}{' '}
            The full history is kept.
          </p>
          <table className="w-full type-caption tabular-nums">
            <thead>
              <tr className="text-muted-soft">
                <th className="py-1 text-left font-normal">#</th>
                {!allFull && (
                  <th className="py-1 text-left font-normal">Why</th>
                )}
                <th className="py-1 text-right font-normal">Context</th>
                <th className="py-1 text-right font-normal">Summary</th>
              </tr>
            </thead>
            <tbody className="text-muted-ink">
              {resumes.map((r, i) => (
                <tr key={r.id} className="border-t border-hairline-soft">
                  <td className="py-1">{i + 1}</td>
                  {!allFull && (
                    <td className="py-1">
                      {r.limit ? 'context full' : 'cache expired'}
                    </td>
                  )}
                  <td className="py-1 text-right">
                    {r.tokensAfter === undefined ? (
                      '–'
                    ) : (
                      <>
                        {r.tokensBefore !== undefined &&
                          `${kilo(r.tokensBefore)} → `}
                        <span className="text-ink">{kilo(r.tokensAfter)}</span>
                      </>
                    )}
                  </td>
                  <td className="py-1 text-right">
                    {memoryAt[i] === undefined ? '–' : kilo(memoryAt[i])}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {saves > 0 &&
            memoryFirst !== undefined &&
            memoryNow !== undefined && (
              <div className="type-caption text-muted-soft">
                Summary grew {kilo(memoryFirst)} → {kilo(memoryNow)} over{' '}
                {saves} {saves === 1 ? 'save' : 'saves'}.
              </div>
            )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Continues the open thread's interrupted turn; absent where that isn't possible, e.g. in a subagent's transcript. */
const ResumeContext = createContext<(() => void) | undefined>(undefined);

/** Continues after the user stopped a turn, offered only on the transcript's last item (by its id); absent where it can't. */
const ContinueStoppedContext = createContext<
  {lastId: string | undefined; onContinue: () => void} | undefined
>(undefined);

/** Continues a turn that failed in the model call; absent where it can't, e.g. in a subagent's transcript. */
const RetryContext = createContext<(() => void) | undefined>(undefined);
/** The id of the reply being streamed, if any, so its unfinished code block isn't highlighted on every token. */
const StreamingContext = createContext<string | undefined>(undefined);
/** Whether this is a bot's conversation, where threads it starts are its tasks: "Messaged" rather than "Thread". */
const InBotContext = createContext(false);
/**
 * In a bot's conversation, its color as hex (the user's bubbles are tinted with it) and its name (for whose reply a
 * quote of one was).
 */
const BotColorContext = createContext<{color?: string; name?: string}>({});
/** In a bot's conversation, its face: on the left of everything it says or does, as in a group chat. */
const BotAvatarContext = createContext<ReactNode>(null);
const NO_PEERS: readonly BotPeer[] = [];

/** The id of the transcript's latest "Worked for…" block, whose work stays rendered while it's folded. */
const LatestWorkedContext = createContext<string | undefined>(undefined);

/** Condenses a thread whose context window filled up into observations and continues from them; absent where it can't. */
const CondenseContext = createContext<(() => void) | undefined>(undefined);

/** What became of each commit request, by its message's id, and whether the thread is still working on it. */
const CommitsContext = createContext<{
  outcomes: Map<string, CommitOutcome>;
  running: boolean;
}>({
  outcomes: new Map(),
  running: false,
});

export function TranscriptView({
  threadId = null,
  items,
  running,
  pricing,
  onShowCost,
  onFork,
  onResume,
  onContinue,
  onRetry,
  onCondense,
  onRetryMemory,
  keyFix,
  onAnswer,
  header,
  pinned,
  onEditWorkingWords,
  bot,
}: {
  /** The thread shown. Its artifacts' cards come from the ArtifactsContext around it. */
  threadId?: string | null;
  items: Item[];
  running: boolean;
  /** Prices for showing what each turn cost; null hides costs. */
  pricing: ModelPricing | null;
  /** Opens the cost breakdown of the turn that has `turnsAfter` turns after it. */
  onShowCost?: (turnsAfter: number) => void;
  /** Starts a new thread with the first `turns` turns of this one; absent hides the fork buttons. */
  onFork?: (turns: number) => void;
  /** Continues a turn that was interrupted; absent hides the button. */
  onResume?: () => void;
  /** Continues a turn the user stopped; absent hides the button. */
  onContinue?: () => void;
  /** Continues a turn that failed in the model call; absent hides the button. */
  onRetry?: () => void;
  /** Continues a turn that filled the context window from observations; absent hides the button. */
  onCondense?: () => void;
  /** Retries a failed observational memory save on the latest turn; absent hides the Retry button. */
  onRetryMemory?: () => void;
  /** Fixes a rejected API key from its error; absent shows the error without a fix. */
  keyFix?: KeyFix;
  onAnswer: Answer;
  /** Shown above the first turn, e.g. where an imported thread came from; hidden while earlier turns aren't loaded. */
  header?: ReactNode;
  /** Stays stuck to the top of the scroll area over the turns, e.g. a bot's name; shown however far back it's loaded. */
  pinned?: ReactNode;
  /** Opens the setting for what the working row says; absent hides its one-time hint. */
  onEditWorkingWords?: () => void;
  /** A bot's conversation: its turns read as messages, with one line saying what it's doing (see `bot-turns.ts`). */
  bot?: BotLook;
}) {
  const end = useRef<HTMLDivElement>(null);
  // Stable callbacks, so memoized rows don't re-render when the parent passes new closures.
  const showCost = useLatest(onShowCost);
  const answer = useLatest(onAnswer) as Answer;
  const [shown, setShown] = useState(FIRST_TURNS);
  const [shownFor, setShownFor] = useState(threadId);
  const top = useRef<HTMLDivElement>(null);

  // Another thread starts from its latest few turns, set before rendering so the old count is never drawn for it.
  if (shownFor !== threadId) {
    setShownFor(threadId);
    setShown(FIRST_TURNS);
  }

  // Once those are on screen and the switch has settled, the rest of the first page renders in one go when the main
  // thread is idle (or sooner, from scrolling up). In one go, not a few turns a frame: each step was its own commit
  // and scroll fix-up while the user watched, which read as the page jerking into place. The transition yields to
  // input while it renders.
  useEffect(() => {
    if (shown >= TURNS_SHOWN) return;
    let live = true;

    const fill = () => {
      if (live) startTransition(() => setShown(n => Math.max(n, TURNS_SHOWN)));
    };

    if (typeof requestIdleCallback === 'function') {
      const idle = requestIdleCallback(fill, {timeout: FILL_WAIT_MS});

      return () => {
        live = false;
        cancelIdleCallback(idle);
      };
    }

    const timer = setTimeout(fill, FILL_WAIT_MS);

    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [threadId, shown]);

  // Sending a message or opening another thread jumps to the end, even from up the transcript.
  const lastUser = items.findLast(item => item.kind === 'user')?.id;
  const awaiting = awaitingUser(items);
  // Back at the end, earlier turns brought in by scrolling up are let go again, so a long read doesn't stay mounted.
  const atEnd = useCallback(
    () => setShown(n => (n > TURNS_SHOWN ? TURNS_SHOWN : n)),
    [],
  );

  const follow = useFollowEnd(end, items, `${threadId}:${lastUser}`, atEnd);

  // Earlier turns rendering in above the latest keep the reader at the end, where they were.
  useLayoutEffect(() => {
    const scroller = follow.scroller();
    if (follow.following() && scroller)
      scroller.scrollTop = scroller.scrollHeight;
  }, [follow, shown]);

  // What the user opened, kept per thread so it survives the fold and coming back to the thread.
  const expanded = useMemo(
    () => (threadId ? expandedFor(threadId) : newExpanded()),
    [threadId],
  );

  const groupCache = useRef<GroupCache | null>(null);
  const isBot = bot !== undefined;
  // Kept as one object while the bot's look holds, so the memoized rows that read it don't re-render.
  const botColor = useMemo(
    () => ({color: bot?.color, name: bot?.name}),
    [bot?.color, bot?.name],
  );

  const grouped = useMemo(
    () =>
      groupItemsCached(items, groupCache, isBot ? groupBotItems : groupItems),
    [items, isBot],
  );

  const lastWorked = grouped.findLast(g => g.kind === 'worked')?.id;
  // A bot's work is never in view while it runs, so there's no place to keep when it folds.
  useKeepReading(
    end,
    follow,
    expanded,
    threadId,
    isBot ? undefined : lastWorked,
  );

  const lastItem = items.at(-1);
  const streamingId =
    running && lastItem?.kind === 'assistant' ? lastItem.id : undefined;

  const segments = useMemo(() => segmentsOf(grouped), [grouped]);
  // Bots this one asked that haven't answered: what they're stuck on goes at the foot of the chat.
  const askedOpen = useMemo(
    () =>
      isBot
        ? [
            ...new Set(
              grouped.flatMap(g =>
                g.kind === 'asked-bot' && !g.answered
                  ? [((g.call.input ?? {}) as {bot?: string}).bot ?? '']
                  : [],
              ),
            ),
          ].filter(Boolean)
        : [],
    [grouped, isBot],
  );

  // Threads this bot started: what they wait on goes at the foot of the chat too, as they're rarely opened.
  const startedIds = useStable(
    useMemo(() => (isBot ? startedThreadIds(grouped) : []), [grouped, isBot]),
    (a, b) => a.length === b.length && a.every((id, i) => id === b[i]),
  );

  const learned = useLearned(threadId);
  const learnedIn = useMemo(
    () => learnedByTurn(learned, segments),
    [learned, segments],
  );

  const stopId = useMemo(() => lastStopId(items), [items]);
  // These are worked out again each frame a reply streams, and every row that reads them re-renders when they're new
  // objects, so an unchanged result keeps its old object.
  const commits = useStable(
    useMemo(
      () => ({outcomes: commitOutcomes(items), running}),
      [items, running],
    ),
    (a, b) => a.running === b.running && sameMap(a.outcomes, b.outcomes),
  );

  const liveProposals = useStable(
    useMemo(() => liveProposalIds(items), [items]),
    sameSet,
  );

  const jobs = useStable(
    useMemo(() => jobIndex(items), [items]),
    sameJobIndex,
  );

  // Only the latest turns are rendered; scrolling to the top brings in earlier ones.
  const hidden = Math.max(0, segments.length - shown);
  useKeepPlace(end, follow, threadId, segments.length, setShown);
  useEffect(() => {
    const el = top.current;
    if (!el || hidden === 0) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting)
        startTransition(() => setShown(n => n + TURNS_SHOWN));
    });

    observer.observe(el);

    return () => observer.disconnect();
  }, [hidden]);

  return (
    <InBotContext.Provider value={isBot}>
      <BotColorContext.Provider value={botColor}>
        <BotAvatarContext.Provider value={bot?.avatar}>
          <BotPeersContext.Provider value={bot?.peers ?? NO_PEERS}>
            <ExpandedContext.Provider value={expanded}>
              <ResumeContext.Provider value={running ? undefined : onResume}>
                <ContinueStoppedContext.Provider
                  value={
                    running || !onContinue
                      ? undefined
                      : {lastId: stopId, onContinue}
                  }
                >
                  <RetryContext.Provider value={running ? undefined : onRetry}>
                    <CondenseContext.Provider
                      value={running ? undefined : onCondense}
                    >
                      <KeyFixContext.Provider
                        value={running ? undefined : keyFix}
                      >
                        <CommitsContext.Provider value={commits}>
                          <LiveProposals.Provider value={liveProposals}>
                            <JobIndexContext.Provider value={jobs}>
                              <StreamingContext.Provider value={streamingId}>
                                <LatestWorkedContext.Provider
                                  value={lastWorked}
                                >
                                  {/* The `chat` container: whether a bot's face has room to hang beside the column (BOT_ROW). */}
                                  <div
                                    className="@container/chat"
                                    // Whose replies a quote of one is (see features/comments).
                                    data-quote-bot={bot?.name}
                                  >
                                    <div
                                      className={cn(
                                        'mx-auto flex max-w-(--content-width) flex-col gap-3 pt-6 pb-4',
                                        COLUMN_GUTTER,
                                        // Set here, not inherited: a subagent's transcript nests inside a bot's.
                                        isBot
                                          ? cn(BOT_GUTTER, STACK_USER_BUBBLES)
                                          : '[--gutter:1.5rem]',
                                      )}
                                    >
                                      {pinned && (
                                        // Starts at the scroll area's edge, fading the turns out as they pass under it.
                                        <div className="pointer-events-none sticky top-0 z-20 -mx-[var(--gutter,1.5rem)] -mt-6 flex justify-center bg-linear-to-b from-surface from-40% to-transparent px-[var(--gutter,1.5rem)] pt-3 pb-6">
                                          {pinned}
                                        </div>
                                      )}
                                      {hidden > 0 ? (
                                        <div ref={top} className="h-px" />
                                      ) : (
                                        header
                                      )}
                                      {segments
                                        .slice(hidden)
                                        .map((seg, i, visible) => {
                                          // Memory marks sit beside the turn's cost; a plain reply has no work block, so its footer shows them.
                                          const workedId = seg.items.findLast(
                                            i => i.kind === 'worked',
                                          )?.id;

                                          const marks: Marks = {
                                            threadId,
                                            recalled: seg.recalled,
                                            learned: learnedIn.get(seg.key),
                                          };

                                          // A bot's folded work: its "Show work" sits on the footer's line, not a row of its own.
                                          const botWorked = seg.items.find(
                                            (
                                              x,
                                            ): x is Extract<
                                              Grouped,
                                              {kind: 'worked'}
                                            > =>
                                              x.kind === 'worked' &&
                                              Boolean(x.bot),
                                          );

                                          const footerMarks =
                                            (workedId === undefined ||
                                              botWorked !== undefined) &&
                                            (seg.recalled ||
                                              learnedIn.has(seg.key));

                                          const isLatest =
                                            i === visible.length - 1;

                                          const memory = memorySummary(
                                            seg.memory,
                                          );

                                          // While a turn is running (no fork-point yet), fold its context-refresh note
                                          // into its last activity row instead of adding a standalone footer row.
                                          const activityId =
                                            !seg.fork &&
                                            memory &&
                                            memory.resumes.length > 0 &&
                                            memory.pending?.phase !== 'failed'
                                              ? seg.items.findLast(
                                                  x => x.kind === 'activity',
                                                )?.id
                                              : undefined;

                                          const footerMemory = activityId
                                            ? null
                                            : memory;

                                          const footer = ((seg.fork &&
                                            (onFork || seg.at !== undefined)) ||
                                            footerMemory ||
                                            footerMarks) && (
                                            <TurnFooter
                                              inline={botWorked !== undefined}
                                              at={seg.fork ? seg.at : undefined}
                                              memory={footerMemory}
                                              marks={
                                                footerMarks ? marks : undefined
                                              }
                                              onFork={
                                                onFork && seg.fork
                                                  ? () =>
                                                      onFork(seg.fork as number)
                                                  : undefined
                                              }
                                              onRetryMemory={
                                                isLatest && !running
                                                  ? onRetryMemory
                                                  : undefined
                                              }
                                            />
                                          );

                                          return (
                                            <div
                                              key={seg.key}
                                              data-turn={hidden + i}
                                              className="group/turn flex flex-col gap-3"
                                            >
                                              {seg.items.map((item, k) =>
                                                // A bot's bubbles, the cards it shows and its lines about asking other bots have
                                                // its icon on their left, so they line up as its words; once for several bubbles
                                                // in a row.
                                                bot &&
                                                (item.kind === 'assistant' ||
                                                  item.kind === 'asked-bot' ||
                                                  item.kind === 'preview' ||
                                                  item.kind === 'proposal' ||
                                                  item.kind === 'question') ? (
                                                  <div
                                                    key={item.id}
                                                    data-bot-reply={
                                                      item.kind === 'assistant'
                                                        ? ''
                                                        : undefined
                                                    }
                                                    className={cn(
                                                      BOT_ROW,
                                                      (item.kind ===
                                                        'preview' ||
                                                        item.kind ===
                                                          'proposal' ||
                                                        item.kind ===
                                                          'question') &&
                                                        'w-full',
                                                    )}
                                                  >
                                                    <span
                                                      className={cn(
                                                        'flex size-[22px] shrink-0',
                                                        item.kind !==
                                                          'asked-bot' &&
                                                          'mt-2.5',
                                                        item.kind ===
                                                          'assistant' &&
                                                          seg.items[k - 1]
                                                            ?.kind ===
                                                            'assistant' &&
                                                          'invisible',
                                                      )}
                                                    >
                                                      {bot.avatar}
                                                    </span>
                                                    {item.kind === 'preview' ||
                                                    item.kind === 'proposal' ||
                                                    item.kind === 'question' ? (
                                                      <div className="min-w-0 flex-1">
                                                        <GroupedItem
                                                          item={item}
                                                          pricing={pricing}
                                                          onShowCost={showCost}
                                                          onAnswer={answer}
                                                        />
                                                      </div>
                                                    ) : (
                                                      <GroupedItem
                                                        item={item}
                                                        pricing={pricing}
                                                        onShowCost={showCost}
                                                        onAnswer={answer}
                                                      />
                                                    )}
                                                  </div>
                                                ) : item === botWorked ? (
                                                  <BotWork
                                                    key={item.id}
                                                    item={botWorked}
                                                    pricing={pricing}
                                                    onShowCost={showCost}
                                                    onAnswer={answer}
                                                    footer={footer || null}
                                                  />
                                                ) : (
                                                  <GroupedItem
                                                    key={item.id}
                                                    item={item}
                                                    pricing={pricing}
                                                    onShowCost={showCost}
                                                    onAnswer={answer}
                                                    marks={
                                                      item.id === workedId
                                                        ? marks
                                                        : undefined
                                                    }
                                                    activityMemory={
                                                      item.id === activityId
                                                        ? (memory ?? undefined)
                                                        : undefined
                                                    }
                                                  />
                                                ),
                                              )}
                                              {!botWorked &&
                                                footer &&
                                                // A bot's tucks into the space before the next message, as its "Show work" does.
                                                (isBot ? (
                                                  <div className="-mb-2">
                                                    {footer}
                                                  </div>
                                                ) : (
                                                  footer
                                                ))}
                                            </div>
                                          );
                                        })}
                                      {askedOpen.length > 0 && (
                                        <AskedBotsWaiting names={askedOpen} />
                                      )}
                                      {startedIds.length > 0 && (
                                        <StartedThreadsWaiting
                                          ids={startedIds}
                                        />
                                      )}
                                      {running &&
                                        bot?.sent?.map(m => (
                                          <div
                                            key={m.id}
                                            data-sent
                                            data-user-bubble
                                            className="my-2 flex max-w-[80%] flex-col items-end self-end"
                                          >
                                            <UserMessageText
                                              tint={bot.color}
                                              text={m.text}
                                            />
                                          </div>
                                        ))}
                                      {running && bot && (
                                        <BotStatusLine
                                          bot={bot}
                                          items={items}
                                          awaiting={awaiting}
                                        />
                                      )}
                                      {running && !bot && (
                                        <div className="inline-flex items-center gap-2.5 type-small text-muted-ink">
                                          {awaiting ? (
                                            <>
                                              <Mascot
                                                size={24}
                                                animated={false}
                                              />
                                              <span>
                                                {awaiting === 'answers'
                                                  ? 'Waiting for your answers'
                                                  : 'Waiting for your approval'}
                                              </span>
                                            </>
                                          ) : (
                                            <>
                                              <Mascot
                                                size={24}
                                                expression="thinking"
                                              />
                                              <WorkingLabel />
                                              {onEditWorkingWords && (
                                                <WorkingWordsHint
                                                  onEdit={onEditWorkingWords}
                                                />
                                              )}
                                            </>
                                          )}
                                        </div>
                                      )}
                                      <div ref={end} />
                                    </div>
                                  </div>
                                </LatestWorkedContext.Provider>
                              </StreamingContext.Provider>
                            </JobIndexContext.Provider>
                          </LiveProposals.Provider>
                        </CommitsContext.Provider>
                      </KeyFixContext.Provider>
                    </CondenseContext.Provider>
                  </RetryContext.Provider>
                </ContinueStoppedContext.Provider>
              </ResumeContext.Provider>
            </ExpandedContext.Provider>
          </BotPeersContext.Provider>
        </BotAvatarContext.Provider>
      </BotColorContext.Provider>
    </InBotContext.Provider>
  );
}

/**
 * When a turn ends while the user is scrolled up reading it, opens its new "Worked for…" block, so what they were
 * reading doesn't fold away, and keeps it at the same place on screen. Runs before paint, so the closed fold never shows.
 */
function useKeepReading(
  end: React.RefObject<HTMLElement | null>,
  follow: FollowEnd,
  expanded: Expanded,
  threadId: string | null,
  lastWorked: string | undefined,
): void {
  const seen = useRef({threadId, lastWorked});
  useLayoutEffect(() => {
    const prev = seen.current;
    seen.current = {threadId, lastWorked};
    // Only a turn folding in this thread while it's shown; not opening a thread, or loading it.
    if (
      prev.threadId !== threadId ||
      !lastWorked ||
      lastWorked === prev.lastWorked ||
      follow.following() ||
      expanded.worked.has(lastWorked)
    )
      return;

    const block = end.current?.parentElement?.querySelector<HTMLDetailsElement>(
      `[data-worked="${CSS.escape(lastWorked)}"]`,
    );

    if (!block) return;

    setWorked(expanded, lastWorked, true);
    // Already open when something inside was.
    block.open = true;
    // The work now sits below the block's summary, where it started before. If the reader was inside it, move them
    // down by as much, so the same lines stay in view.
    const scroller = follow.scroller();
    const first = block.querySelector(':scope > div')?.firstElementChild;
    if (!scroller || !first) return;
    const top = block.getBoundingClientRect().top;
    if (top < scroller.getBoundingClientRect().top)
      scroller.scrollTop += first.getBoundingClientRect().top - top;
  }, [end, follow, expanded, threadId, lastWorked]);
}

/** One turn of the transcript, ending at its fork point, so hovering anywhere in it reveals the fork button. */
interface Segment {
  key: string;
  items: Exclude<Grouped, {kind: 'fork-point'}>[];
  fork?: number;
  /** When the turn finished, if known. */
  at?: number;
  /** Memory changes during or right after the turn, shown in its footer on hover rather than as rows. */
  memory: MemoryItem[];
  /** Long-term memory entries brought up for the agent during the turn. */
  recalled?: RecalledEntry[];
}

type MemoryItem = Extract<Item, {kind: 'memory'}>;

function segmentsOf(grouped: Grouped[]): Segment[] {
  const segments: Segment[] = [];
  let current: Segment | null = null;

  for (const item of grouped) {
    if (item.kind === 'memory') {
      // Memory saved after a turn ended belongs to that turn's footer.
      const owner = current ?? segments.at(-1);

      if (owner) {
        owner.memory.push(item as MemoryItem);
        continue;
      }
    }

    if (item.kind === 'fork-point') {
      if (current) {
        current.fork = item.turns;
        current.at = item.at;
        current.recalled = item.recalled;
      }

      current = null;
      continue;
    }

    if (!current) {
      current = {key: item.id, items: [], memory: []};
      segments.push(current);
    }

    current.items.push(item);
  }

  return segments;
}

/** How many turns render at first, and how many more each time the reader scrolls to the top. */
const TURNS_SHOWN = 20;

/** How many turns a thread opens with, painted first; the rest of `TURNS_SHOWN` follow once the main thread is idle. */
const FIRST_TURNS = 3;

/** The longest the rest of the first page waits for an idle moment. */
const FILL_WAIT_MS = 1000;

/** A stable function that calls the latest `fn`, or undefined when there is none. */
function useLatest<A extends unknown[], R>(
  fn: ((...args: A) => R) | undefined,
): ((...args: A) => R) | undefined {
  const ref = useRef(fn);
  ref.current = fn;
  const stable = useCallback(
    (...args: A) => (ref.current as (...args: A) => R)(...args),
    [],
  );

  return fn ? stable : undefined;
}

/**
 * Whether two grouped items would render the same. Groups are rebuilt on every change, but the items inside them keep
 * their identity until they change, so compare groups by their contents and everything else by reference.
 */
function sameGrouped(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((x, i) => sameGrouped(x, b[i]));
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const kind = (a as {kind?: unknown}).kind;
  if (!GROUP_KINDS.has(kind as string) || kind !== (b as {kind?: unknown}).kind)
    return false;
  const ka = Object.keys(a);

  return (
    ka.length === Object.keys(b).length &&
    ka.every(k =>
      sameGrouped(
        (a as Record<string, unknown>)[k],
        (b as Record<string, unknown>)[k],
      ),
    )
  );
}

const GROUP_KINDS = new Set([
  'worked',
  'activity',
  'agents',
  'threads',
  'proposal',
  'question',
  'preview',
]);

/** Where the reader was in a thread they scrolled up in: a turn by its index, and how far its top was below the view's. */
interface Place {
  turn: number;
  offset: number;
}

/** Where each thread was left, for this session; threads left at the end aren't here and open at the end. */
const places = new Map<string, Place>();

/**
 * Puts the reader back where they were reading when they come back to a thread they had scrolled up in, instead of at
 * its end. Turns are found by index, which stays the same as later turns are added.
 */
function useKeepPlace(
  end: React.RefObject<HTMLElement | null>,
  follow: FollowEnd,
  threadId: string | null,
  turns: number,
  setShown: React.Dispatch<React.SetStateAction<number>>,
): void {
  const pending = useRef<Place | null>(null);
  const shownId = useRef(threadId);
  shownId.current = threadId;
  const total = useRef(turns);
  total.current = turns;

  const turnEl = (turn: number) =>
    end.current?.parentElement?.querySelector<HTMLElement>(
      `:scope > [data-turn="${turn}"]`,
    ) ?? null;

  const viewTop = (scroller: Element) =>
    scroller === document.scrollingElement
      ? 0
      : scroller.getBoundingClientRect().top;

  // Opening a thread: render down from the turn it was left at, and hold off following its end.
  useLayoutEffect(() => {
    const saved = threadId ? places.get(threadId) : undefined;
    pending.current = null;
    if (!saved || saved.turn >= total.current) return;
    follow.hold();
    pending.current = saved;
    setShown(n => Math.max(n, total.current - saved.turn));
  }, [threadId, follow, setShown]);

  // Once that turn is on screen, scroll it to where it was. Checked after each render until then.
  useLayoutEffect(() => {
    const want = pending.current;
    const scroller = follow.scroller();
    if (!want || !scroller) return;

    if (want.turn >= total.current) {
      pending.current = null;

      return;
    }

    const el = turnEl(want.turn);
    if (!el) return;
    pending.current = null;
    scroller.scrollTop +=
      el.getBoundingClientRect().top - viewTop(scroller) - want.offset;
  });

  // Note the first turn in view as the reader scrolls, at most once a frame; at the end, forget it.
  useEffect(() => {
    const scroller = follow.scroller();
    if (!scroller) return;
    const target: Element | Window =
      scroller === document.scrollingElement ? window : scroller;

    let frame = 0;

    const save = () => {
      frame = 0;
      const id = shownId.current;
      if (!id || pending.current) return;

      if (follow.following()) {
        places.delete(id);

        return;
      }

      const top = viewTop(scroller);
      const rows =
        end.current?.parentElement?.querySelectorAll<HTMLElement>(
          ':scope > [data-turn]',
        ) ?? [];

      for (const row of rows) {
        const box = row.getBoundingClientRect();
        if (box.bottom <= top) continue;
        places.set(id, {
          turn: Number(row.dataset.turn),
          offset: box.top - top,
        });

        return;
      }
    };

    const onScroll = () => {
      frame ||= requestAnimationFrame(save);
    };

    target.addEventListener('scroll', onScroll, {passive: true});

    return () => {
      cancelAnimationFrame(frame);
      target.removeEventListener('scroll', onScroll);
    };
  }, [end, follow]);
}

/** Whether the transcript is following its end, and the element it scrolls in, once found. */
interface FollowEnd {
  following: () => boolean;
  scroller: () => Element | null;
  /** Stops following, e.g. to put the reader back where they were reading. */
  hold: () => void;
}

/** How close to the bottom, in pixels, still counts as reading the latest. */
const FOLLOW_SLACK = 32;

/**
 * Keeps the transcript scrolled to its end as items arrive while the reader is at the bottom. It lets go once they
 * scroll up to read something, and follows again when they come back down or when `restart` changes.
 */
function useFollowEnd(
  end: React.RefObject<HTMLElement | null>,
  items: unknown,
  restart: string,
  onAtEnd?: () => void,
): FollowEnd {
  const following = useRef(true);
  const scrollerRef = useRef<Element | null>(null);
  // Read from effects only; one stable object, so effects that take it don't re-run.
  const [follow] = useState<FollowEnd>(() => ({
    following: () => following.current,
    scroller: () => scrollerRef.current,
    hold: () => {
      following.current = false;
    },
  }));

  // Whether the reader has clicked or typed in the transcript since it was opened or they last sent. From then on,
  // what grows in it is something they opened (a "Worked for…" fold, a long message), which keeps its place.
  const touched = useRef(false);
  // Where the last scroll event left the view, to tell the reader scrolling up from rows growing under them.
  const lastTop = useRef(-Infinity);
  const lastHeight = useRef(0);
  const atEnd = useRef(onAtEnd);
  atEnd.current = onAtEnd;
  // Before paint and before later layout effects, so one that puts the reader back somewhere can hold it after.
  useLayoutEffect(() => {
    following.current = true;
    touched.current = false;
    lastTop.current = -Infinity;
    lastHeight.current = 0;
  }, [restart]);

  // Found once, before the effect below first scrolls, and before paint, so a reader put back somewhere has it.
  useLayoutEffect(() => {
    let el = end.current?.parentElement ?? null;
    while (el && !/auto|scroll|overlay/.test(getComputedStyle(el).overflowY))
      el = el.parentElement;
    const scroller = el ?? document.scrollingElement;
    scrollerRef.current = scroller;
    if (!scroller) return;
    const target: HTMLElement | Window = el ?? window;

    // Only the reader moving up lets go. Away from the end without having moved up means rows grew below the view (a
    // page sizing itself, earlier turns rendering in), which isn't the reader leaving; letting go then would also save
    // that spot as where they were reading, and the thread would open there next time. A move up while the content
    // changed height is layout too, unless the reader has a hand on it: a page shrinking for a moment before it grows
    // pulls the view up with it.
    const onScroll = () => {
      const top = scroller.scrollTop;
      const height = scroller.scrollHeight;
      const up =
        top < lastTop.current &&
        (height === lastHeight.current || touched.current);

      lastTop.current = top;
      lastHeight.current = height;
      if (height - top - scroller.clientHeight <= FOLLOW_SLACK) {
        following.current = true;
        atEnd.current?.();
      } else if (up) following.current = false;
      else if (following.current && !touched.current)
        scroller.scrollTop = height;
    };

    // A wheel up lets go at once, before an item arriving in the same frame can pull the reader back down.
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) following.current = false;
    };

    target.addEventListener('scroll', onScroll, {passive: true});
    target.addEventListener('wheel', onWheel as EventListener, {
      passive: true,
    });

    // Rows that size themselves after they render (inline pages, diffs, images) grow the transcript after it was
    // scrolled to its end, leaving a just-opened thread somewhere in the middle. Follow them down too.
    const content = end.current?.parentElement;

    const onTouch = () => {
      touched.current = true;
    };

    const resized = new ResizeObserver(() => {
      if (following.current && !touched.current)
        scroller.scrollTop = scroller.scrollHeight;
    });

    // On the scroller rather than the content, so dragging its scrollbar counts too.
    target.addEventListener('pointerdown', onTouch, {passive: true});
    target.addEventListener('keydown', onTouch, {passive: true});
    if (content) resized.observe(content);

    return () => {
      target.removeEventListener('scroll', onScroll);
      target.removeEventListener('wheel', onWheel as EventListener);
      target.removeEventListener('pointerdown', onTouch);
      target.removeEventListener('keydown', onTouch);
      resized.disconnect();
    };
  }, [end]);

  // Setting the one scroller's position is cheaper than scrollIntoView, which walks and scrolls every ancestor.
  useEffect(() => {
    if (!following.current) return;
    const scroller = scrollerRef.current;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    else end.current?.scrollIntoView({block: 'end'});
  }, [items, end]);

  return follow;
}

/**
 * Reads commit outcomes itself, so only commit cards re-render when they change. Reading the context in every
 * transcript item would re-render them all on each streamed token, defeating their memo.
 */
function CommitRequest({
  id,
  ...rest
}: {id: string} & Pick<
  React.ComponentProps<typeof CommitRequestCard>,
  'paths' | 'push'
>) {
  const commits = useContext(CommitsContext);

  return (
    <CommitRequestCard
      {...rest}
      outcome={commits.outcomes.get(id)}
      running={commits.running}
    />
  );
}

/** A reply; while it's the one streaming, a code block it ends in is left unhighlighted until it closes. */
function AssistantText({id, text}: {id: string; text: string}) {
  const streaming = useContext(StreamingContext) === id;

  return <Markdown text={text} streaming={streaming} />;
}

/** What long-term memory gave a turn and took from it. */
interface Marks {
  threadId: string | null;
  recalled?: RecalledEntry[];
  learned?: MemoryLearned[];
}

interface GroupedItemProps {
  item: Grouped;
  pricing: ModelPricing | null;
  onShowCost?: (turnsAfter: number) => void;
  onAnswer: Answer;
  /** For a turn's work block, shown beside its cost. */
  marks?: Marks;
  /** For the latest activity row of an in-progress turn, folded into its summary line. */
  activityMemory?: NonNullable<ReturnType<typeof memorySummary>>;
}

const sameMarks = (a?: Marks, b?: Marks) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.threadId === b.threadId &&
    a.recalled === b.recalled &&
    a.learned === b.learned);

const sameActivityMemory = (
  a?: NonNullable<ReturnType<typeof memorySummary>>,
  b?: NonNullable<ReturnType<typeof memorySummary>>,
) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.resumes.length === b.resumes.length &&
    a.saves === b.saves &&
    a.observing === b.observing &&
    a.memoryNow === b.memoryNow);

const GroupedItem = memo(
  GroupedItemBody,
  (a: GroupedItemProps, b: GroupedItemProps) =>
    a.pricing === b.pricing &&
    a.onShowCost === b.onShowCost &&
    a.onAnswer === b.onAnswer &&
    sameMarks(a.marks, b.marks) &&
    sameActivityMemory(a.activityMemory, b.activityMemory) &&
    sameGrouped(a.item, b.item),
);

function GroupedItemBody({
  item,
  pricing,
  onShowCost,
  onAnswer,
  marks,
  activityMemory,
}: GroupedItemProps) {
  const inBot = useContext(InBotContext);
  const {color: botColor, name: botName} = useContext(BotColorContext);
  const botAvatar = useContext(BotAvatarContext);

  switch (item.kind) {
    case 'worked':
      return (
        <WorkedGroup
          item={item}
          pricing={pricing}
          onShowCost={onShowCost}
          onAnswer={onAnswer}
          marks={marks}
        />
      );
    case 'activity':
      return (
        <ActivityGroup
          items={item.items}
          tail={
            activityMemory && <MemoryChip summary={activityMemory} inActivity />
          }
        />
      );
    case 'agents':
      return <AgentsCard calls={item.calls} pricing={pricing} />;
    case 'asked-bot':
      return (
        <AskedBotRow
          call={item.call}
          answered={item.answered}
          reply={item.reply}
        />
      );

    case 'user': {
      if (item.intent?.kind === 'resume') {
        // Continuing a stopped turn reads as one reply, with only a faint divider where it resumed.
        if (item.intent.after === 'stopped')
          return (
            <div className="flex items-center gap-2 type-caption text-muted-soft">
              <span className="h-px flex-1 border-t border-dashed border-hairline" />
              Resumed
              <span className="h-px flex-1 border-t border-dashed border-hairline" />
            </div>
          );
        // After an interruption or a failure the card above already says it continued.
        if (item.intent.after !== 'context-full') return null;

        return (
          <div className="flex items-center gap-1.5 self-end px-1.5 py-[3px] type-small text-muted-soft">
            Continued where it stopped
          </div>
        );
      }

      // A bot's routine sent it, not the user: a quiet line saying what it asked, not a bubble from them.
      if (item.intent?.kind === 'routine')
        return (
          <div className="my-1 flex items-center gap-2 type-small text-muted-soft">
            <CalendarClockIcon size={13} className="shrink-0" />
            <span className="min-w-0 truncate" title={item.text}>
              Routine · {item.text.split('\n')[0]}
            </span>
            <span className="h-px flex-1 border-t border-hairline" />
          </div>
        );

      // A trigger sent it, when something happened: the same quiet line, saying what happened rather than its ask.
      if (item.intent?.kind === 'trigger')
        return (
          <div className="my-1 flex items-center gap-2 type-small text-muted-soft">
            <ZapIcon size={13} className="shrink-0" />
            <span className="min-w-0 truncate" title={item.text}>
              Trigger · {item.intent.summary}
            </span>
            <span className="h-px flex-1 border-t border-hairline" />
          </div>
        );

      // Another bot handed this over: whose request it is, then what they asked, rather than a bubble from the user.
      // Or another bot answered what this one asked it: the same line, saying whose answer it is. A thread a bot
      // started reads the same, from the bot; and its answer, back in the bot's conversation, opens the thread.
      // In a bot's conversation another bot speaks as a teammate: its face, its name, its words.
      if (
        inBot &&
        (item.intent?.kind === 'bot' || item.intent?.kind === 'bot-reply')
      )
        return (
          <div
            className="contents"
            data-quote="bot"
            data-quote-from={item.intent.fromName}
            data-quote-item={item.id}
          >
            <PeerMessage
              avatar={botAvatar}
              id={item.intent.fromId}
              name={item.intent.fromName}
              kind={
                item.intent.kind === 'bot'
                  ? 'asked'
                  : item.intent.failed
                    ? 'failed'
                    : 'replied'
              }
              text={stripHandoff(item.text)}
            />
          </div>
        );

      // A thread a bot handed work to came back: a card like the one for starting it, the report under its row.
      if (item.intent?.kind === 'task-reply')
        return (
          <ThreadReportCard
            avatar={inBot ? botAvatar : undefined}
            threadId={item.intent.threadId}
            title={item.intent.title}
            failed={item.intent.failed}
            text={stripHandoff(item.text)}
          />
        );

      // Another of the user's threads messaged this one: which, and a way back to where it sent it.
      if (item.intent?.kind === 'thread')
        return (
          <ThreadMessage
            threadId={item.intent.threadId}
            title={item.intent.title}
            text={stripHandoff(item.text)}
          />
        );

      if (
        item.intent?.kind === 'bot' ||
        item.intent?.kind === 'bot-reply' ||
        item.intent?.kind === 'task'
      ) {
        const intent = item.intent;

        return (
          <div
            className={cn('flex flex-col gap-1.5', !inBot && 'my-1')}
            data-quote="bot"
            data-quote-from={intent.fromName}
            data-quote-item={item.id}
          >
            <div
              className={cn(
                'flex items-center gap-2 type-small text-muted-soft',
                inBot && 'pl-1',
              )}
            >
              <BotIcon size={13} className="shrink-0" />
              <span className="min-w-0 truncate">
                {intent.kind === 'bot' ? (
                  <>
                    From <BotName id={intent.fromId} name={intent.fromName} />
                  </>
                ) : intent.kind === 'task' ? (
                  `From ${intent.fromName}`
                ) : intent.failed ? (
                  <>
                    <BotName id={intent.fromId} name={intent.fromName} />{' '}
                    couldn't finish
                  </>
                ) : (
                  <>
                    Answer from{' '}
                    <BotName id={intent.fromId} name={intent.fromName} />
                  </>
                )}
              </span>
              {!inBot && (
                <span className="h-px flex-1 border-t border-hairline" />
              )}
            </div>
            {/* The brief a thread got is its whole job, so it shows in full; a handoff or answer is cut short. */}
            <p
              className={cn(
                'whitespace-pre-wrap type-small text-muted-ink',
                intent.kind !== 'task' && 'line-clamp-4',
                // In a bot's conversation it's a message that came in: a quiet outlined bubble, the bot's reply below.
                inBot &&
                  'max-w-[80%] self-start rounded-[20px] rounded-bl-[6px] border border-hairline px-4 py-2.5',
              )}
              title={
                intent.kind === 'task' ? undefined : stripHandoff(item.text)
              }
            >
              {stripHandoff(item.text)}
            </p>
          </div>
        );
      }

      const comments = parseCommentsMessage(item.text);
      const review = comments ? null : parseReviewMessage(item.text);
      const commit = item.intent?.kind === 'commit' ? item.intent : null;

      return (
        <div
          className="my-2 flex max-w-[80%] flex-col items-end gap-2 self-end"
          data-user-bubble
          data-quote="message"
          data-quote-item={item.id}
        >
          {item.attachments.length > 0 && (
            <div className="flex flex-wrap justify-end gap-2">
              {item.attachments.map(a => (
                <SentAttachment
                  key={a.id}
                  threadId={item.threadId}
                  attachment={a}
                />
              ))}
            </div>
          )}
          {commit ? (
            <CommitRequest
              id={item.id}
              paths={commit.paths}
              push={commit.push}
            />
          ) : comments ? (
            <CommentsMessageCard
              message={comments}
              text={item.text}
              replyLabel={botName ? `${botName}’s reply` : undefined}
            />
          ) : review ? (
            <ReviewMessageCard review={review} />
          ) : (
            item.text && (
              <UserMessageText
                tint={botColor}
                text={item.text}
                renderImage={n => {
                  // `[Image n]` counts the attached images only, as the composer numbered them.
                  const image = item.attachments.filter(a =>
                    a.mediaType.startsWith('image/'),
                  )[n - 1];

                  return image ? (
                    <SentImageChip
                      threadId={item.threadId}
                      attachment={image}
                      n={n}
                    />
                  ) : null;
                }}
              />
            )
          )}
          {/* In a chat, sending while the other side works is just the next message. */}
          {item.steered && !inBot && (
            <span className="px-1.5 type-caption text-muted-soft">
              Steered while working
            </span>
          )}
          {item.switchedTo && (
            <span className="px-1.5 type-caption text-muted-soft">
              {item.switchedTo.effort
                ? `${item.switchedTo.model} · ${item.switchedTo.effort}`
                : item.switchedTo.model}
            </span>
          )}
        </div>
      );
    }

    case 'assistant':
      // A bot talks in bubbles, each thing it says one bubble, as in a chat; its icon sits beside them.
      if (inBot)
        return (
          <div
            className="min-w-0 rounded-[20px] rounded-tl-[6px] bg-surface-card px-4 py-2.5 text-[15px] leading-[1.55] wrap-break-word text-ink dark:bg-surface-strong"
            data-quote="reply"
            data-quote-item={item.id}
          >
            <AssistantText id={item.id} text={item.text} />
          </div>
        );

      return (
        // Prose lines stop at 72 characters (WCAG 1.4.8 asks for at most 80); code blocks and tables keep the full width.
        <div
          className="text-[15px] leading-[1.6] wrap-break-word text-prose [&_:is(p,li,blockquote,h1,h2,h3,h4)]:max-w-[72ch]"
          data-quote="reply"
          data-quote-item={item.id}
        >
          <AssistantText id={item.id} text={item.text} />
        </div>
      );
    case 'approval':
      return <ApprovalCard item={item} onAnswer={onAnswer} />;
    case 'threads':
      return (
        <StartedThreadsCard
          avatar={inBot ? botAvatar : undefined}
          started={item.items.flatMap(i =>
            i.approval.action.kind === 'app' &&
            i.approval.action.proposal.domain === 'thread'
              ? [
                  {
                    proposal: i.approval.action.proposal,
                    starting: i.call?.status === 'running',
                  },
                ]
              : [],
          )}
        />
      );
    case 'proposal':
      return (
        <ProposalCard
          item={item.approval}
          call={item.call}
          onAnswer={onAnswer}
        />
      );
    case 'question':
      return <QuestionCard item={item.approval} onAnswer={onAnswer} />;
    case 'preview':
      if (item.call.tool === SHOW_VIEW)
        return <ViewCard callId={item.call.id} input={item.call.input} />;

      return <ArtifactCard callId={item.call.id} />;
    case 'memory':
      return <MemoryDivider item={item} />;
    case 'notice':
      if (item.resumable || item.resumed)
        return <ResumeNotice resumed={!!item.resumed} />;
      if (item.authFailed)
        return (
          <KeyErrorCard
            text={item.text}
            offer={item.authFailed.offer}
            resolved={item.authFailed.resolved}
          />
        );
      if (item.turnFailed)
        return (
          <FailedNotice
            text={item.text}
            offer={item.turnFailed.offer}
            resumed={!!item.turnFailed.resumed}
          />
        );
      if (item.contextFull)
        return (
          <ContextFullNotice text={item.text} offer={item.contextFull.offer} />
        );

      if (item.tone === 'info') {
        const row = (
          <div className="flex w-fit items-center gap-1.5 px-1.5 py-[3px] type-small text-muted-soft">
            <span className="flex size-3 shrink-0 items-center justify-center">
              <SquareIcon size={8} className="fill-current opacity-70" />
            </span>
            {item.text}
          </div>
        );

        if (item.text !== 'Stopped.' && !item.paused) return row;

        return <StoppedNotice id={item.id} row={row} paused={!!item.paused} />;
      }

      return (
        <TranscriptNotice status="error" title="Something went wrong">
          {item.text}
          {item.sandboxFailed && <CloudSettingsLink />}
        </TranscriptNotice>
      );
    default:
      return null;
  }
}

/** The id of the latest "Stopped." marker, unless the user has sent anything since; other trailing items don't count. */
/** `value`, or the one given before when `equal` finds them the same, so what depends on it doesn't change. */
function useStable<T>(value: T, equal: (a: T, b: T) => boolean): T {
  const kept = useRef(value);
  if (kept.current !== value && !equal(kept.current, value))
    kept.current = value;

  return kept.current;
}

function sameSet<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;

  return true;
}

/** Whether two maps hold the same keys with shallowly equal values. */
function sameMap<K, V extends object>(
  a: ReadonlyMap<K, V>,
  b: ReadonlyMap<K, V>,
): boolean {
  if (a.size !== b.size) return false;

  for (const [k, x] of a) {
    const y = b.get(k);
    if (!y) return false;
    const xs = Object.entries(x);
    if (xs.length !== Object.keys(y).length) return false;
    for (const [key, v] of xs)
      if ((y as Record<string, unknown>)[key] !== v) return false;
  }

  return true;
}

function lastStopId(items: Item[]): string | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (!item) continue;
    if (item.kind === 'user' || item.kind === 'assistant') return undefined;
    if (item.kind === 'notice' && (item.text === 'Stopped.' || item.paused))
      return item.id;
  }

  return undefined;
}

/** The muted "Stopped." or paused marker, with a Continue button while it's the last thing in the thread. */
function StoppedNotice({
  id,
  row,
  paused,
}: {
  id: string;
  row: React.ReactElement;
  paused: boolean;
}) {
  const stopped = useContext(ContinueStoppedContext);
  const canContinue = stopped && stopped.lastId === id;

  return (
    <div className="flex items-center gap-2">
      <Tooltip>
        <TooltipTrigger render={row} />
        <TooltipContent>
          {paused
            ? 'The agent paused this response.'
            : 'You stopped this response.'}
        </TooltipContent>
      </Tooltip>
      {canContinue && (
        <Button size="sm" variant="outline" onClick={stopped.onContinue}>
          Continue
        </Button>
      )}
    </div>
  );
}

/** Under a cloud sandbox failure: where its keys are fixed. Absent where settings can't be opened, e.g. in a subagent. */
function CloudSettingsLink() {
  const fix = useContext(KeyFixContext);
  if (!fix) return null;

  return (
    <button
      type="button"
      onClick={fix.openCloudSettings}
      className="mt-1 block cursor-pointer underline underline-offset-4 hover:text-ink"
    >
      Open cloud settings
    </button>
  );
}

/** Who a bot is, for the line saying what it's doing. */
export interface BotLook {
  name: string;
  /** Its icon, at about 20px. */
  avatar: ReactNode;
  /** Its color as hex, which tints the user's bubbles in its conversation. */
  color?: string;
  /** What it's doing, in a few words; absent while those are still being written. */
  status?: string;
  /**
   * Messages the user sent while it works that it hasn't put in the conversation yet: they show as sent at once, as in a
   * chat, and take their place in the conversation when it replies to them or reads them.
   */
  sent?: {id: string; text: string}[];
  /** The user's other bots, so the ones it talks to show by name and open on a click. */
  peers?: readonly BotPeer[];
}

/**
 * While a bot works: one line under its icon saying what it's doing, in place of its steps. What it did so far is a
 * hover away, never in the conversation.
 */
function BotStatusLine({
  bot,
  items,
  awaiting,
}: {
  bot: BotLook;
  items: Item[];
  awaiting: 'answers' | 'approval' | null;
}) {
  const steps = useMemo(() => botSteps(items), [items]);
  const text = awaiting
    ? awaiting === 'answers'
      ? 'Waiting for your answers'
      : 'Waiting for your go-ahead'
    : (bot.status ?? 'Working on it');

  return (
    <div
      data-bot-status
      // Its face hangs in the margin where its bubbles' does, and the words start where a bubble's text does.
      className={cn(BOT_ROW, '-mt-1.5 items-center py-1')}
    >
      <span className="flex size-[22px] shrink-0">{bot.avatar}</span>
      <Tooltip>
        <TooltipTrigger render={<span className="cursor-default px-4" />}>
          <span
            className={cn(
              'text-[15px]',
              awaiting
                ? 'text-muted-ink'
                : // Light passing over the words, left to right, while it works.
                  'animate-shimmer bg-[linear-gradient(90deg,var(--color-muted-soft)_0%,var(--color-muted-soft)_40%,var(--color-ink)_50%,var(--color-muted-soft)_60%,var(--color-muted-soft)_100%)] bg-size-[250%_100%] bg-clip-text text-transparent',
            )}
          >
            {text}
          </span>
        </TooltipTrigger>
        <TooltipContent
          side="bottom"
          align="start"
          className="max-w-80 flex-col items-start gap-1 py-2"
        >
          {steps.length > 0 ? (
            steps.map(s => <span key={s}>{s}</span>)
          ) : (
            <span>Getting started</span>
          )}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}

function WorkedGroup({
  item,
  pricing,
  onShowCost,
  onAnswer,
  marks,
}: {
  item: Extract<Grouped, {kind: 'worked'}>;
  pricing: ModelPricing | null;
  onShowCost?: (turnsAfter: number) => void;
  onAnswer: Answer;
  marks?: Marks;
}) {
  const cost = item.steps.length > 0 ? totalCost(item.steps, pricing) : null;

  // Folds closed unless the user opened something inside while the turn ran, or chose to open or close it before.
  const expanded = useContext(ExpandedContext);
  const open = workedOpen(expanded, item);
  // A closed fold's work isn't rendered until it's first opened: most never are, and a long thread has hundreds. The
  // latest turn's always is, as the reader may be partway through it when it folds (see `useKeepReading`).
  const latest = useContext(LatestWorkedContext) === item.id;
  const [opened, setOpened] = useState(open);

  return (
    <details
      data-worked={item.id}
      className="group/worked border-b border-hairline pb-2"
      open={open}
      onToggle={e => {
        // React also runs this for every <details> nested inside.
        if (e.target !== e.currentTarget) return;
        setWorked(expanded, item.id, e.currentTarget.open);
        if (e.currentTarget.open) setOpened(true);
      }}
    >
      <summary
        // Rendered before the fold opens, so it never opens empty for a frame.
        onClick={() => setOpened(true)}
        className="flex cursor-pointer list-none items-center gap-1.5 px-1.5 py-[3px] type-small text-muted-soft transition-[color] duration-(--duration-fast) ease-(--ease-out) hover:text-ink [&::-webkit-details-marker]:hidden"
      >
        {item.durationMs === undefined
          ? 'Worked'
          : `Worked for ${formatDuration(item.durationMs)}`}
        <ChevronRightIcon
          size={12}
          className="shrink-0 transition-transform duration-(--duration-fast) ease-(--ease-out) group-open/worked:rotate-90"
        />
        <span className="ml-auto flex items-center gap-2">
          {marks && <MemoryMarks {...marks} />}
          {cost !== null && (
            <CostTag
              usd={cost}
              className="dark:opacity-70"
              onClick={onShowCost && (() => onShowCost(item.turnsAfter))}
            >
              Cost of this message
            </CostTag>
          )}
        </span>
      </summary>
      {(opened || open || latest) && (
        <div className="mt-2 flex flex-col gap-3">
          {item.items.map(child => (
            <GroupedItem
              key={child.id}
              item={child}
              pricing={pricing}
              onShowCost={onShowCost}
              onAnswer={onAnswer}
            />
          ))}
        </div>
      )}
    </details>
  );
}

/**
 * A bot's finished work, under its answer: "Show work" appears on hovering the turn, and opens what it did, how long
 * it took and what it cost.
 */
function BotWork({
  item,
  pricing,
  onShowCost,
  onAnswer,
  footer,
}: {
  item: Extract<Grouped, {kind: 'worked'}>;
  pricing: ModelPricing | null;
  onShowCost?: (turnsAfter: number) => void;
  onAnswer: Answer;
  /** The turn's time and fork button, on the same line as "Show work". */
  footer: ReactNode;
}) {
  const cost = item.steps.length > 0 ? totalCost(item.steps, pricing) : null;
  const expanded = useContext(ExpandedContext);
  const [open, setOpen] = useState(() => workedOpen(expanded, item));

  return (
    // Closed, its line tucks into the space before the next message, so the chat keeps a chat's spacing.
    <div
      data-worked={item.id}
      className={cn('flex flex-col', !open && '-mb-2')}
    >
      <div className="flex min-h-5 items-center gap-3 px-1.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            setWorked(expanded, item.id, !open);
            setOpen(!open);
          }}
          className={cn(
            'cursor-pointer type-caption text-muted-soft transition-opacity duration-(--duration-fast) hover:text-ink focus-visible:opacity-100',
            !open && 'opacity-0 group-hover/turn:opacity-100',
          )}
        >
          {open ? 'Hide work' : 'Show work'}
        </button>
        {open && (
          <span className="flex items-center gap-2 type-caption text-muted-soft">
            {item.durationMs !== undefined && formatDuration(item.durationMs)}
            {cost !== null && (
              <CostTag
                usd={cost}
                className="dark:opacity-70"
                onClick={onShowCost && (() => onShowCost(item.turnsAfter))}
              >
                Cost of this message
              </CostTag>
            )}
          </span>
        )}
        {footer}
      </div>
      {open && (
        <div className="mt-1 ml-1.5 flex flex-col gap-3 border-l border-hairline py-1 pl-3">
          {item.items.map(child => (
            <GroupedItem
              key={child.id}
              item={child}
              pricing={pricing}
              onShowCost={onShowCost}
              onAnswer={onAnswer}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * An interrupted turn: what was kept, with Continue beside it. Once continued, it shows the resolved state with no
 * button.
 */
function ResumeNotice({resumed}: {resumed: boolean}) {
  const context = useContext(ResumeContext);
  const onResume = resumed ? undefined : context;

  return (
    <TranscriptNotice
      status={resumed ? 'done' : 'error'}
      title={resumed ? 'Turn resumed' : 'Turn interrupted'}
      pill={resumed ? 'Continued' : undefined}
      action={onResume && {label: 'Continue', onClick: onResume}}
    >
      {resumed
        ? 'n8n Loop closed mid-turn. The agent continued from the last finished step.'
        : `n8n Loop closed mid-turn. Work up to the last finished step is saved${onResume ? ', and Continue picks up from there.' : '.'}`}
    </TranscriptNotice>
  );
}

/**
 * A turn that failed in the model call (a dropped stream, a provider error): the provider's reason with Continue beside
 * it, and once continued, the resolved state.
 */
function FailedNotice({
  text,
  offer,
  resumed,
}: {
  text: string;
  offer: boolean;
  resumed: boolean;
}) {
  const context = useContext(RetryContext);
  const onRetry = offer ? context : undefined;

  return (
    <TranscriptNotice
      status={resumed ? 'done' : 'error'}
      title={resumed ? 'Turn resumed' : 'Turn failed'}
      pill={resumed ? 'Continued' : undefined}
      action={onRetry && {label: 'Continue', onClick: onRetry}}
    >
      {text}
      {onRetry &&
        ' Work up to the last finished step is saved, and Continue picks up from there.'}
    </TranscriptNotice>
  );
}

/** The turn stopped short of the context window: why, and how to go on. Not an error, so it reads as info. */
function ContextFullNotice({text, offer}: {text: string; offer: boolean}) {
  const onCondense = useContext(CondenseContext);
  const canContinue = offer && onCondense;

  return (
    <TranscriptNotice
      status="info"
      title="Context window full"
      icon={<GaugeIcon />}
      action={
        canContinue
          ? {label: 'Condense and continue', onClick: onCondense}
          : undefined
      }
    >
      {text}
      {canContinue &&
        ' The earlier conversation can be condensed into observations, and the agent continues from those. The full history is kept.'}
    </TranscriptNotice>
  );
}

/**
 * Sits under a finished reply: the fork button and when the turn finished, hidden until the turn is hovered so they
 * don't compete with the conversation. A turn without a work block also shows its memory marks here, which stay in
 * view: seeing them is how the user knows what the agent knows about them.
 *
 * Built like an activity row (same inset, gap, text size and dots), so its first icon sits on the chevrons' column
 * whether or not the fork and time are there.
 */
function TurnFooter({
  at,
  onFork,
  memory,
  marks,
  onRetryMemory,
  inline = false,
}: {
  /** Sits in another row (a bot's "Show work" line) instead of a line of its own. */
  inline?: boolean;
  at?: number;
  onFork?: () => void;
  memory: ReturnType<typeof memorySummary>;
  /** What a turn without a work block was given from long-term memory and taught it: always shown, unlike the rest. */
  marks?: Marks;
  /** Retries a failed memory save on this turn. */
  onRetryMemory?: () => void;
}) {
  // Always-visible memory states (saving or failed) sit flush left so they don't float past invisible hover-only items.
  const memoryAlwaysVisible = Boolean(memory?.pending);
  const hasMeta = Boolean(onFork || at !== undefined);

  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-1.5 gap-y-1 type-small text-muted-soft',
        inline ? 'flex-1' : '-mt-1 px-1.5 py-[3px]',
      )}
    >
      {memoryAlwaysVisible && memory && (
        <MemoryChip summary={memory} onRetry={onRetryMemory} />
      )}
      {memoryAlwaysVisible && hasMeta && (
        <span className="opacity-0 transition-opacity duration-(--duration-fast) ease-(--ease-out) group-hover/turn:opacity-100">
          <Dot />
        </span>
      )}
      {onFork && <ForkButton onClick={onFork} />}
      {at !== undefined && (
        <time
          dateTime={new Date(at).toISOString()}
          title={new Date(at).toLocaleString(undefined, {
            dateStyle: 'full',
            timeStyle: 'short',
          })}
          className="opacity-0 transition-opacity duration-(--duration-fast) ease-(--ease-out) group-hover/turn:opacity-100"
        >
          {finishedAt(at)}
        </time>
      )}
      {!memoryAlwaysVisible && memory && hasMeta && (
        <span className="opacity-0 transition-opacity duration-(--duration-fast) ease-(--ease-out) group-hover/turn:opacity-100">
          <Dot />
        </span>
      )}
      {!memoryAlwaysVisible && memory && (
        <MemoryChip summary={memory} onRetry={onRetryMemory} />
      )}
      {marks && <MemoryMarks {...marks} className="ml-auto" />}
    </div>
  );
}

/** "just now", "5 minutes ago" or "3 hours ago" within the last day; otherwise a plain date and time. */
function finishedAt(ms: number): string {
  const minutes = Math.floor((Date.now() - ms) / 60_000);
  if (minutes < 1) return 'just now';
  const rtf = new Intl.RelativeTimeFormat(undefined, {numeric: 'auto'});
  if (minutes < 60) return rtf.format(-minutes, 'minute');
  if (minutes < 24 * 60) return rtf.format(-Math.floor(minutes / 60), 'hour');

  return new Date(ms).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

/** Faint until hovered, so it doesn't compete with the conversation. */
function ForkButton({onClick}: {onClick: () => void}) {
  return (
    <div className="flex">
      <Tooltip>
        <TooltipTrigger
          render={<button type="button" />}
          onClick={onClick}
          aria-label="Start a new thread from this point"
          className="inline-flex cursor-pointer items-center text-muted-soft opacity-0 transition-[color,opacity] duration-(--duration-fast) ease-(--ease-out) hover:text-ink hover:opacity-100 focus-visible:opacity-100 group-hover/turn:opacity-60"
        >
          <ForkIcon size={12} />
        </TooltipTrigger>
        <TooltipContent>Start a new thread from this point</TooltipContent>
      </Tooltip>
    </div>
  );
}

/** Thumbnails already loaded, by thread and attachment, so revisiting a thread shows them at once. */
const previewCache = new Map<string, string | null>();

/** An attachment's thumbnail: undefined while it loads, null when there is none. */
function useAttachmentPreview(threadId: string, attachment: Attachment) {
  const key = `${threadId}/${attachment.id}`;
  const kind = fileView(attachment.id)?.kind;
  // An SVG is its own thumbnail, served with scripts blocked (and an <img> runs none anyway).
  const svg =
    kind === 'svg' ? previewSrc(attachmentUrl(threadId, attachment.id)) : null;

  const isImage = attachment.mediaType.startsWith('image/') && !svg;
  const [preview, setPreview] = useState<string | null | undefined>(
    () => svg ?? previewCache.get(key),
  );

  useEffect(() => {
    if (!isImage) return;

    if (previewCache.has(key)) {
      setPreview(previewCache.get(key));

      return;
    }

    let live = true;
    host
      .attachmentPreview(threadId, attachment.id)
      .then(url => {
        previewCache.set(key, url);
        if (live) setPreview(url);
      })
      .catch(() => live && setPreview(null));

    return () => {
      live = false;
    };
  }, [key, isImage, threadId, attachment.id]);

  return {kind, svg, isImage, preview: svg ?? preview};
}

/** `[Image n]` in a sent message, drawn as the composer's image chip: thumbnail and label; copies as `[Image n]`. */
function SentImageChip({
  threadId,
  attachment,
  n,
}: {
  threadId: string;
  attachment: Attachment;
  n: number;
}) {
  const {svg, preview} = useAttachmentPreview(threadId, attachment);
  const [open, setOpen] = useState(false);
  const full = useCallback(
    () => host.attachmentImage(threadId, attachment.id),
    [threadId, attachment.id],
  );

  return (
    <span
      data-image-text={`[Image ${n}]`}
      title={attachment.name}
      role="button"
      tabIndex={0}
      onClick={() => preview && setOpen(true)}
      onKeyDown={e => {
        if ((e.key === 'Enter' || e.key === ' ') && preview) {
          e.preventDefault();
          setOpen(true);
        }
      }}
      className="mx-px inline cursor-zoom-in rounded-[6px] transition-colors duration-(--duration-fast) hover:bg-ink/10 box-decoration-clone bg-ink/[0.06] py-px pr-1.5 pl-[3px] align-baseline text-ink selection:bg-transparent data-selected:bg-(--color-selection)"
    >
      {preview ? (
        <img
          src={preview}
          alt=""
          className="mr-1 inline-block size-[15px] -translate-y-px rounded-[3px] bg-ink/10 object-cover align-middle ring-1 ring-hairline"
        />
      ) : (
        <span className="mr-1 inline-block size-[15px] -translate-y-px rounded-[3px] bg-ink/10 align-middle ring-1 ring-hairline" />
      )}
      <span>Image {n}</span>
      {preview && (
        <Dialog open={open} onOpenChange={setOpen}>
          {open && (
            <ImageViewer
              name={attachment.name}
              preview={preview}
              full={svg ?? full}
            />
          )}
        </Dialog>
      )}
    </span>
  );
}

function SentAttachment({
  threadId,
  attachment,
}: {
  threadId: string;
  attachment: Attachment;
}) {
  const {kind, svg, isImage, preview} = useAttachmentPreview(
    threadId,
    attachment,
  );

  const full = useCallback(
    () => host.attachmentImage(threadId, attachment.id),
    [threadId, attachment.id],
  );

  const loadText = useCallback(
    () => host.attachmentText(threadId, attachment.id),
    [threadId, attachment.id],
  );

  const view: AttachmentView | undefined =
    kind === 'page' || kind === 'pdf' || kind === 'video' || kind === 'audio'
      ? {kind, src: previewSrc(attachmentUrl(threadId, attachment.id))}
      : kind === 'text'
        ? {kind, load: loadText}
        : undefined;

  const openExternal = useCallback(
    () =>
      void local()
        ?.openAttachment(threadId, attachment.id)
        .catch(() => {}),
    [threadId, attachment.id],
  );

  // Hold a thumbnail-sized slot while the preview loads, rather than flashing the wider file-name chip.
  if (isImage && preview === undefined) {
    return (
      <div className="size-12 shrink-0 rounded-lg border border-hairline bg-surface-soft" />
    );
  }

  return (
    <AttachmentChip
      name={attachment.name}
      preview={svg ?? preview ?? null}
      full={svg ?? full}
      view={view}
      onOpenExternal={
        attachment.mediaType.startsWith('image/') || !local()
          ? undefined
          : openExternal
      }
    />
  );
}
