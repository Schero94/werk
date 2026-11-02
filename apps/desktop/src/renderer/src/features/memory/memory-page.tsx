import {
  type MemoryChange,
  type MemoryEntry,
  type MemoryDetail,
  type MemoryProposal,
  type MemoryRevision,
  type MemoryScope,
} from '@rokura/protocol';
import type {SettingsUpdate} from '@shared/inputs';
import type {AppSettings} from '@shared/types';
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  HistoryIcon,
  MessageSquareTextIcon,
  PinIcon,
  PinOffIcon,
  SearchIcon,
} from 'lucide-react';
import {type ReactNode, useEffect, useMemo, useRef, useState} from 'react';

import {ChipSelect} from '@/components/chip-select';
import {EmptyState} from '@/components/empty-state';
import {
  CheckIcon,
  MoreIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
  XIcon,
} from '@/components/icons';
import {
  Page,
  PageBody,
  PageDescription,
  PageHeader,
  PageTitle,
} from '@/components/page';
import {
  SettingsCard,
  SettingsCount,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupTitle,
} from '@/components/settings-group';
import {Button} from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {cn} from '@/lib/utils';

import {
  findAll,
  type MemoryData,
  type MemoryPlace,
  type MemoryView,
  placesOf,
  placeView,
} from './use-memory';

const day = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

/** A quiet date for a row: "Today", "Yesterday", "Oct 28", or with the year when it isn't this one. */
const shortDay = (ms: number) => {
  const d = new Date(ms);
  const now = new Date();
  const days = Math.round(
    (new Date(now.toDateString()).getTime() -
      new Date(d.toDateString()).getTime()) /
      86_400_000,
  );

  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';

  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(d.getFullYear() === now.getFullYear() ? {} : {year: 'numeric'}),
  });
};

/** Memory text with `backticked` spans shown as inline code, so ids and names stand apart from the prose. */
function MemoryText({text}: {text: string}) {
  return text.split(/(`[^`\n]+`)/).map((part, i) =>
    part.length > 2 && part.startsWith('`') && part.endsWith('`') ? (
      <code
        key={i}
        className="rounded-sm bg-surface-card px-1 py-px font-mono text-[0.86em] break-all text-ink"
      >
        {part.slice(1, -1)}
      </code>
    ) : (
      part
    ),
  );
}

/** A short mono label in capitals, the brand's capsule: dates, kinds, states. */
function Capsule({
  children,
  tone = 'plain',
}: {
  children: ReactNode;
  tone?: 'plain' | 'accent';
}) {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center gap-1 rounded-(--radius-pill) px-2 type-eyebrow text-[10px]/[14px] text-muted-ink uppercase [&_svg]:size-3',
        tone === 'plain' ? 'bg-surface-card' : 'bg-primary text-ink',
      )}
    >
      {children}
    </span>
  );
}

/** Runs an action and keeps its error to show beside it. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (f: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);

    try {
      await f();

      return true;
    } catch (err) {
      setError(ipcErrorMessage(err));

      return false;
    } finally {
      setBusy(false);
    }
  };

  return {busy, error, run};
}

function ErrorLine({error}: {error: string | null}) {
  return error ? (
    <span className="type-caption text-danger-ink">{error}</span>
  ) : null;
}

/** The Memory section: one page for what waits for approval, the open thread's notes, or one place's entries. */
export function MemoryPage({
  data,
  view,
  onView,
  settings,
  onSave,
  onOpenThread,
}: {
  data: MemoryData;
  view: MemoryView;
  onView: (view: MemoryView) => void;
  settings: AppSettings;
  onSave: (update: SettingsUpdate) => Promise<void>;
  onOpenThread: (threadId: string) => void;
}): ReactNode {
  const place = view.startsWith('scope:')
    ? data.places.find(p => placeView(p.key) === view)
    : undefined;

  return (
    <Page wide>
      <PageBody key={view}>
        {view === 'pending' ? (
          <PendingView data={data} settings={settings} onSave={onSave} />
        ) : view === 'thread' && data.threadId ? (
          <ThreadView data={data} onView={onView} />
        ) : (
          <PlaceView
            place={place ?? data.places[0]!}
            onOpenThread={onOpenThread}
          />
        )}
      </PageBody>
    </Page>
  );
}

/* ---------------------------------------------------------------- A place */

function PlaceView({
  place,
  onOpenThread,
}: {
  place: MemoryPlace;
  onOpenThread: (threadId: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [archived, setArchived] = useState(false);
  const [adding, setAdding] = useState(false);
  const [entries, setEntries] = useState<MemoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const load = () =>
      void findAll([place.scope], {text: query, all: archived})
        .then(found => {
          if (!live) return;
          setEntries(
            archived ? found.filter(e => isArchived(e, Date.now())) : found,
          );

          setError(null);
        })
        .catch(err => live && setError(ipcErrorMessage(err)));

    load();
    const off = window.rokura.onMemoryChanged(load);

    return () => {
      live = false;
      off();
    };
  }, [place.scope, query, archived]);

  // Entries keep the host's order: best match first when searching, else pinned then most recent. Without a search,
  // pinned comes first, then topics by size; with one, topics follow their best match (Map keeps first-seen order).
  const searching = query.trim() !== '';
  const topics = useMemo(() => {
    const groups = new Map<string, MemoryEntry[]>();

    for (const e of entries ?? []) {
      const topic = e.pinned ? 'Pinned' : e.topic || 'General';
      groups.set(topic, [...(groups.get(topic) ?? []), e]);
    }

    if (searching) return [...groups];

    return [...groups].sort(
      ([a, x], [b, y]) =>
        Number(b === 'Pinned') - Number(a === 'Pinned') || y.length - x.length,
    );
  }, [entries, searching]);

  const isUser = place.scope.kind === 'user';

  return (
    <>
      <PageHeader>
        <div className="flex items-center gap-2">
          <PageTitle className="min-w-0 flex-1 truncate">
            {isUser ? 'Your memory' : place.name}
          </PageTitle>
          <Button onClick={() => setAdding(true)} disabled={adding}>
            <PlusIcon size={14} /> Add memory
          </Button>
        </div>
      </PageHeader>

      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <SearchIcon
            size={14}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-ink"
          />
          <Input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search"
            aria-label="Search memory"
            className="pl-8"
            spellCheck={false}
          />
        </div>
        <ChipSelect
          small
          title="Show"
          label={archived ? 'Archived' : 'Active'}
          value={archived ? 'archived' : 'active'}
          aria-label="Show"
          onValueChange={v => setArchived(v === 'archived')}
          options={[
            {value: 'active', label: 'Active'},
            {value: 'archived', label: 'Archived'},
          ]}
        />
      </div>

      <ErrorLine error={error} />

      {adding && (
        <AddEntry scope={place.scope} onDone={() => setAdding(false)} />
      )}

      {entries === null ? null : topics.length === 0 ? (
        <SettingsCard>
          <EmptyState
            title={
              query
                ? 'Nothing matches'
                : archived
                  ? 'Nothing archived'
                  : 'Nothing remembered yet'
            }
            detail={
              query
                ? 'Try other words, or look in archived entries.'
                : isUser
                  ? 'Tell the agent how you like to work, or add a memory here.'
                  : 'The agent suggests facts worth keeping as it works in this project.'
            }
          />
        </SettingsCard>
      ) : (
        topics.map(([topic, list]) => (
          <SettingsGroup key={topic}>
            <SettingsGroupHead>
              <SettingsGroupTitle className="first-letter:uppercase">
                {topic}
              </SettingsGroupTitle>
              <SettingsCount>{list.length}</SettingsCount>
            </SettingsGroupHead>
            <SettingsCard>
              {list.map(e => (
                <EntryRow key={e.id} entry={e} onOpenThread={onOpenThread} />
              ))}
            </SettingsCard>
          </SettingsGroup>
        ))
      )}
    </>
  );
}

/** Marked stale, or past its expiry: kept, but no longer shown to the agent. */
const isArchived = (e: MemoryEntry, now: number) =>
  e.status === 'stale' || (e.expires ?? Infinity) < now;

/** Thread ids look like UUIDs; other sources (a dream, a manual add) don't open anything. */
const isThread = (source: string) => /^[0-9a-f-]{36}$/i.test(source);

function AddEntry({scope, onDone}: {scope: MemoryScope; onDone: () => void}) {
  const [text, setText] = useState('');
  const {busy, error, run} = useAction();

  const add = async () => {
    const ok = await run(() =>
      window.rokura.memoryApply(scope, {
        kind: 'add',
        fields: {text: text.trim(), confidence: 'observed'},
      }),
    );

    if (ok) onDone();
  };

  return (
    <SettingsCard className="gap-3 p-4">
      <form
        className="flex flex-col gap-3"
        onSubmit={e => {
          e.preventDefault();
          void add();
        }}
      >
        <Textarea
          autoFocus
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Escape') onDone();
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void add();
          }}
          placeholder={
            scope.kind === 'user'
              ? 'For example: I prefer small commits with short messages'
              : 'For example: Run tests with pnpm test, not npm'
          }
          rows={2}
          maxLength={500}
        />
        <div className="flex items-center gap-2">
          <span className="flex-1 type-caption text-muted-ink">
            One fact, in a sentence. Never paste keys or passwords.
          </span>
          <ErrorLine error={error} />
          <Button type="button" variant="ghost" size="sm" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={busy || !text.trim()}>
            Save
          </Button>
        </div>
      </form>
    </SettingsCard>
  );
}

/** Memory text cut to one line, with "Show more" when it doesn't fit or there are details behind it. */
function ClampedText({
  text,
  details,
  muted,
}: {
  text: string;
  details?: readonly MemoryDetail[];
  muted: boolean;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);

  // Measured while clamped; re-measured when the row's width changes.
  useEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);

    return () => ro.disconnect();
  }, [text, open]);

  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5">
      <p
        ref={ref}
        className={cn(
          'max-w-[68ch] type-body leading-relaxed text-pretty text-ink',
          !open && 'line-clamp-1',
          muted && 'text-muted-ink',
        )}
      >
        <MemoryText text={text} />
      </p>
      {open && !!details?.length && (
        <dl className="mt-1.5 mb-1 grid max-w-[68ch] grid-cols-[auto_1fr] gap-x-4 gap-y-1 type-small">
          {details.map((d, i) => (
            <div key={i} className="contents">
              <dt className="text-muted-ink">{d.key}</dt>
              <dd className="min-w-0 font-mono text-[0.9em] break-words text-ink">
                {d.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {(overflows || open || !!details?.length) && (
        <button
          type="button"
          aria-expanded={open}
          className="w-fit cursor-pointer type-caption text-muted-soft transition-[color] duration-(--duration-fast) hover:text-ink"
          onClick={() => setOpen(o => !o)}
        >
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  );
}

function EntryRow({
  entry,
  onOpenThread,
}: {
  entry: MemoryEntry;
  onOpenThread: (threadId: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(entry.text);
  const [history, setHistory] = useState<MemoryRevision[] | null>(null);
  const {busy, error, run} = useAction();
  // When the row first showed; an entry expiring while the page is open shows as archived on the next visit.
  const [now] = useState(Date.now);
  const archived = isArchived(entry, now);

  const update = (change: MemoryChange) =>
    run(() => window.rokura.memoryApply(entry.scope, change));

  const save = async () => {
    if (
      await update({
        kind: 'update',
        entryId: entry.id,
        fields: {text: text.trim()},
      })
    )
      setEditing(false);
  };

  return (
    <div className="group/entry relative flex flex-col gap-2 border-b border-hairline-soft px-4 py-3.5 last:border-b-0">
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          {editing ? (
            <Textarea
              autoFocus
              value={text}
              onChange={e => setText(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Escape') {
                  setText(entry.text);
                  setEditing(false);
                }

                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save();
              }}
              rows={2}
            />
          ) : (
            <ClampedText
              text={entry.text}
              details={entry.details}
              muted={archived}
            />
          )}
          {(entry.pinned ||
            entry.confidence === 'inferred' ||
            archived ||
            error) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {entry.pinned && (
                <Capsule tone="accent">
                  <PinIcon /> Pinned
                </Capsule>
              )}
              {entry.confidence === 'inferred' && <Capsule>Inferred</Capsule>}
              {entry.status === 'stale' && <Capsule>Stale</Capsule>}
              {entry.status !== 'stale' && archived && (
                <Capsule>Expired</Capsule>
              )}
              <ErrorLine error={error} />
            </div>
          )}
        </div>

        {!editing && (
          <span
            className="shrink-0 pt-0.5 type-caption whitespace-nowrap text-muted-ink tabular-nums transition-opacity duration-(--duration-fast) group-focus-within/entry:opacity-0 group-hover/entry:opacity-0 group-has-data-popup-open/entry:opacity-0"
            title={`${entry.version > 1 ? 'Edited' : 'Added'} ${day(entry.updatedAt)}`}
          >
            {shortDay(entry.updatedAt)}
            {entry.version > 1 && ' · edited'}
          </span>
        )}

        {editing ? (
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setText(entry.text);
                setEditing(false);
              }}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={busy || !text.trim()}
              onClick={() => void save()}
            >
              Save
            </Button>
          </div>
        ) : (
          // Quiet until the row is hovered or focused, so a long list reads as text.
          // Sits over the date, which fades out as these fade in.
          <div className="absolute top-2.5 right-3 flex items-center gap-0.5 opacity-0 transition-opacity duration-(--duration-fast) group-focus-within/entry:opacity-100 group-hover/entry:opacity-100 has-data-popup-open:opacity-100">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Edit"
              title="Edit"
              onClick={() => setEditing(true)}
            >
              <PencilIcon size={14} />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="More"
                    title="More"
                  />
                }
              >
                <MoreIcon size={14} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                <DropdownMenuItem
                  onClick={() =>
                    void update({
                      kind: 'update',
                      entryId: entry.id,
                      fields: {pinned: !entry.pinned},
                    })
                  }
                >
                  {entry.pinned ? (
                    <PinOffIcon size={14} />
                  ) : (
                    <PinIcon size={14} />
                  )}
                  {entry.pinned ? 'Unpin' : 'Pin to top'}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    void update({
                      kind: 'update',
                      entryId: entry.id,
                      fields: {},
                      status: entry.status === 'stale' ? 'active' : 'stale',
                    })
                  }
                >
                  {entry.status === 'stale' ? (
                    <ArchiveRestoreIcon size={14} />
                  ) : (
                    <ArchiveIcon size={14} />
                  )}
                  {entry.status === 'stale' ? 'Restore' : 'Archive'}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    history
                      ? setHistory(null)
                      : void run(async () =>
                          setHistory(
                            await window.rokura.memoryHistory(entry.id),
                          ),
                        )
                  }
                >
                  <HistoryIcon size={14} />
                  {history ? 'Hide history' : 'Show history'}
                </DropdownMenuItem>
                {isThread(entry.source) && (
                  <DropdownMenuItem onClick={() => onOpenThread(entry.source)}>
                    <MessageSquareTextIcon size={14} />
                    Open the thread it came from
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() =>
                    void update({kind: 'remove', entryId: entry.id})
                  }
                >
                  <TrashIcon size={14} />
                  Forget
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>

      {history && (
        <ol className="flex flex-col gap-2 border-l-2 border-hairline pl-3">
          {history.map(r => (
            <li key={r.version} className="flex items-start gap-2">
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span
                  className={cn(
                    'type-small text-body',
                    !r.after && 'text-muted-ink italic',
                  )}
                >
                  {r.after ? r.after.text : 'Forgotten'}
                </span>
                <span className="flex flex-wrap gap-1.5">
                  <Capsule>{new Date(r.at).toLocaleString()}</Capsule>
                  <Capsule>{r.actor === 'user' ? 'You' : r.actor}</Capsule>
                  {r.version === entry.version && <Capsule>Current</Capsule>}
                </span>
              </span>
              {r.version !== entry.version && r.after && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void run(() =>
                      window.rokura.memoryRevert(entry.id, r.version),
                    )
                  }
                >
                  Restore this
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/* --------------------------------------------------------- Waiting for you */

function PendingView({
  data,
  settings,
  onSave,
}: {
  data: MemoryData;
  settings: AppSettings;
  onSave: (update: SettingsUpdate) => Promise<void>;
}) {
  const {busy, error, run} = useAction();
  // The entries that changes and removals are about, to show what they replace.
  const [targets, setTargets] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    const scopes = data.pending
      .filter(p => p.change.kind !== 'add')
      .map(p => p.scope);

    if (!scopes.length) return;
    let live = true;
    void findAll(scopes, {all: true}).then(
      found => live && setTargets(new Map(found.map(e => [e.id, e.text]))),
    );

    return () => {
      live = false;
    };
  }, [data.pending]);

  const placeName = (scope: MemoryScope) =>
    placesOf(data.projects).find(
      p =>
        p.scope.kind === scope.kind &&
        JSON.stringify(p.scope) === JSON.stringify(scope),
    )?.name ?? 'A project';

  return (
    <>
      <PageHeader>
        <PageTitle>Waiting for you</PageTitle>
        <PageDescription>
          What the agent wants to remember, change or forget. Keep what's right,
          reword what's close, dismiss the rest.
        </PageDescription>
      </PageHeader>

      <SettingsCard>
        <div className="flex items-center gap-3 px-4 py-3">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="type-small font-medium text-ink">
              Save new memories
            </span>
            <span className="type-caption text-muted-ink">
              {settings.memoryAskFirst
                ? 'The agent asks before it remembers anything. Its suggestions wait here.'
                : 'The agent saves what it learns right away. You can edit, archive or forget anything later.'}
            </span>
          </span>
          <ChipSelect
            small
            title="Save new memories"
            label={settings.memoryAskFirst ? 'Ask me first' : 'Automatically'}
            value={settings.memoryAskFirst ? 'ask' : 'auto'}
            aria-label="Save new memories"
            onValueChange={value =>
              void onSave({memoryAskFirst: value === 'ask'})
            }
            options={[
              {value: 'auto', label: 'Automatically'},
              {value: 'ask', label: 'Ask me first'},
            ]}
          />
        </div>
      </SettingsCard>

      {data.pending.length === 0 ? (
        <SettingsCard>
          <EmptyState
            title="You're all caught up"
            detail="New suggestions show up here as the agent works."
          />
        </SettingsCard>
      ) : (
        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>Suggestions</SettingsGroupTitle>
            <SettingsCount>{data.pending.length}</SettingsCount>
            <span className="flex-1" />
            <ErrorLine error={error} />
            {data.pending.length > 1 && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  void run(() =>
                    Promise.all(
                      data.pending.map(p => window.rokura.memoryApprove(p.id)),
                    ),
                  )
                }
              >
                Keep all
              </Button>
            )}
          </SettingsGroupHead>
          <SettingsCard>
            {data.pending.map(p => (
              <PendingRow
                key={p.id}
                proposal={p}
                place={placeName(p.scope)}
                current={
                  p.change.kind === 'add'
                    ? undefined
                    : targets.get(p.change.entryId)
                }
              />
            ))}
          </SettingsCard>
        </SettingsGroup>
      )}
    </>
  );
}

const KIND_LABEL = {add: 'New', update: 'Change', remove: 'Forget'} as const;

function PendingRow({
  proposal,
  place,
  current,
}: {
  proposal: MemoryProposal;
  place: string;
  /** The text of the entry it changes or forgets. */
  current?: string;
}) {
  const {change} = proposal;
  const original = change.kind === 'remove' ? '' : (change.fields.text ?? '');
  const [text, setText] = useState(original);
  const [editing, setEditing] = useState(false);
  const {busy, error, run} = useAction();

  const keep = () =>
    run(() =>
      window.rokura.memoryApprove(
        proposal.id,
        change.kind !== 'remove' && text.trim() !== original
          ? ({
              ...change,
              fields: {...change.fields, text: text.trim()},
            } as MemoryChange)
          : undefined,
      ),
    );

  return (
    <div className="flex flex-col gap-2 border-b border-hairline-soft px-4 py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <Capsule tone={change.kind === 'add' ? 'accent' : 'plain'}>
          {KIND_LABEL[change.kind]}
        </Capsule>
        <Capsule>{proposal.scope.kind === 'user' ? 'You' : place}</Capsule>
        <Capsule>{day(proposal.createdAt)}</Capsule>
      </div>
      {editing ? (
        <Textarea
          autoFocus
          value={text}
          onChange={e => setText(e.target.value)}
          rows={2}
        />
      ) : (
        <p
          className={cn(
            'type-body text-pretty text-ink',
            change.kind === 'remove' && 'text-muted-ink line-through',
          )}
        >
          {change.kind === 'remove' ? (current ?? 'An entry') : text}
        </p>
      )}
      {change.kind === 'update' && current && !editing && (
        <p className="type-small text-muted-ink line-through decoration-muted-ink/50">
          {current}
        </p>
      )}
      {proposal.reason && (
        <p className="type-caption text-muted-ink">{proposal.reason}</p>
      )}
      <div className="flex items-center gap-1.5">
        <ErrorLine error={error} />
        <span className="flex-1" />
        {change.kind !== 'remove' && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setEditing(!editing)}
            disabled={busy}
          >
            <PencilIcon size={12} /> {editing ? 'Done' : 'Reword'}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void run(() => window.rokura.memoryReject(proposal.id))
          }
          disabled={busy}
        >
          <XIcon size={12} /> Dismiss
        </Button>
        <Button
          size="sm"
          onClick={() => void keep()}
          disabled={busy || (change.kind !== 'remove' && !text.trim())}
        >
          <CheckIcon size={12} /> {change.kind === 'remove' ? 'Forget' : 'Keep'}
        </Button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ This thread */

/** An observation line without its bullet, priority and time: "* 🔴 (18:56) User asked…" → "User asked…". */
function noteText(line: string): string {
  return line
    .replace(/^\s*[*-]\s*/, '')
    .replace(/^(\p{Extended_Pictographic}\uFE0F?\s*)+/u, '')
    .replace(/^\(\d{1,2}:\d{2}(?:[–-]\d{1,2}:\d{2})?\)\s*/, '')
    .trim();
}

/**
 * The open thread's short-term memory: what the Observer wrote down so far. Read-only, as the Observer rewrites it;
 * a line worth keeping beyond the thread can be kept in long-term memory.
 */
function ThreadView({
  data,
  onView,
}: {
  data: MemoryData;
  onView: (view: MemoryView) => void;
}) {
  const threadId = data.threadId!;
  const [notes, setNotes] = useState<{id: string; text: string | null}>({
    id: '',
    text: null,
  });

  const [kept, setKept] = useState<Map<string, string>>(new Map());
  const {error, run} = useAction();

  useEffect(() => {
    let live = true;
    const load = () =>
      void window.rokura
        .memoryThreadNotes(threadId)
        .then(text => live && setNotes({id: threadId, text}))
        .catch(() => live && setNotes({id: threadId, text: null}));

    load();
    // Observations land after turns; the workspace changes then too.
    const off = window.rokura.onWorkspaceChanged(load);

    return () => {
      live = false;
      off();
    };
  }, [threadId]);

  const projectPlace = data.threadProject
    ? placesOf([data.threadProject])[1]
    : undefined;

  const lines = (notes.id === threadId ? (notes.text ?? '') : '')
    .split('\n')
    .filter(l => /^\s*[*-]\s/.test(l))
    .map(l => ({key: l, text: noteText(l), sub: /^\s{2,}/.test(l)}))
    .filter(l => l.text);

  const keep = async (key: string, text: string, place: MemoryPlace) => {
    const ok = await run(() =>
      window.rokura.memoryApply(place.scope, {
        kind: 'add',
        fields: {text: text.slice(0, 500), confidence: 'observed'},
      }),
    );

    if (ok) setKept(new Map(kept).set(key, place.key));
  };

  const you = data.places[0]!;

  return (
    <>
      <PageHeader>
        <PageTitle>This thread</PageTitle>
        <PageDescription>
          What the agent noted in the open thread so far. These notes stay with
          the thread. Keep a line to remember it in every thread.
        </PageDescription>
      </PageHeader>

      <ErrorLine error={error} />

      {lines.length === 0 ? (
        <SettingsCard>
          <EmptyState
            title="No notes yet"
            detail="The agent writes notes once a thread gets long. Check back after a few more turns."
          />
        </SettingsCard>
      ) : (
        <SettingsCard>
          {lines.map(l => {
            const keptIn = kept.get(l.key);

            return (
              <div
                key={l.key}
                className={cn(
                  'group/note flex items-start gap-3 border-b border-hairline-soft px-4 py-2.5 last:border-b-0',
                  l.sub && 'pl-10',
                )}
              >
                <p className="min-w-0 flex-1 type-small text-pretty text-body">
                  {l.text}
                </p>
                {keptIn ? (
                  <button
                    type="button"
                    className="flex shrink-0 cursor-pointer items-center gap-1 type-caption text-muted-ink hover:text-ink"
                    onClick={() => onView(placeView(keptIn))}
                  >
                    <CheckIcon size={12} /> Kept
                  </button>
                ) : (
                  <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity duration-(--duration-fast) group-focus-within/note:opacity-100 group-hover/note:opacity-100">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => void keep(l.key, l.text, you)}
                    >
                      Keep for me
                    </Button>
                    {projectPlace && (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => void keep(l.key, l.text, projectPlace)}
                      >
                        Keep for project
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </SettingsCard>
      )}
    </>
  );
}
