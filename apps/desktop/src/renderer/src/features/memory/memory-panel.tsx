import {
  type MemoryChange,
  type MemoryEntry,
  type MemoryProposal,
  type MemoryRevision,
  type MemoryScope,
  memoryScopeKey,
} from '@rokura/protocol';
import type {Project} from '@rokura/protocol/host-api/types';
import {SearchIcon} from 'lucide-react';
import {useCallback, useEffect, useMemo, useState} from 'react';

import {EmptyState} from '@/components/empty-state';
import {CheckIcon, PencilIcon, TrashIcon, XIcon} from '@/components/icons';
import {ItemDetail, ItemName, ItemRow, ItemText} from '@/components/item-row';
import {
  SettingsCard,
  SettingsCount,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupTitle,
} from '@/components/settings-group';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {cn} from '@/lib/utils';

import {scopeLabel} from './memory-proposal-card';

interface Scope {
  scope: MemoryScope;
  label: string;
}

/** Yours, then each repository or project, named after the projects that use it. */
function scopesOf(projects: Project[]): Scope[] {
  const out = new Map<string, Scope>([
    ['user', {scope: {kind: 'user'}, label: 'Yours · every project'}],
  ]);

  for (const p of projects) {
    const remotes = [
      ...new Set(
        p.sources.flatMap(s => (s.repo?.remote ? [s.repo.remote] : [])),
      ),
    ];

    const scopes: MemoryScope[] = remotes.length
      ? remotes.map(remote => ({kind: 'repo', remote}))
      : [{kind: 'project', projectId: p.id}];

    for (const scope of scopes) {
      const key = memoryScopeKey(scope);
      const label =
        scope.kind === 'repo' ? `${p.name} · ${scope.remote}` : p.name;

      if (!out.has(key)) out.set(key, {scope, label});
    }
  }

  return [...out.values()];
}

const day = (ms: number) => new Date(ms).toLocaleDateString();

function useMemoryData(scopes: Scope[], query: string, all: boolean) {
  const [entries, setEntries] = useState<MemoryEntry[]>([]);
  const [pending, setPending] = useState<MemoryProposal[]>([]);
  const [error, setError] = useState<string | null>(null);
  const list = useMemo(() => scopes.map(s => s.scope), [scopes]);

  const refresh = useCallback(async () => {
    try {
      // The host's query takes 10 scopes at most; ask in batches.
      const batches: MemoryScope[][] = [];
      for (let i = 0; i < list.length; i += 10)
        batches.push(list.slice(i, i + 10));
      const found = await Promise.all(
        batches.map(b =>
          window.rokura.memoryFind({
            scopes: b,
            ...(query.trim() && {text: query.trim()}),
            all,
            limit: 500,
          }),
        ),
      );

      setEntries(found.flat());
      setPending(await window.rokura.memoryProposals());
      setError(null);
    } catch (err) {
      setError(ipcErrorMessage(err));
    }
  }, [list, query, all]);

  useEffect(() => {
    void refresh();

    return window.rokura.onMemoryChanged(() => void refresh());
  }, [refresh]);

  return {entries, pending, error};
}

/** Everything long-term memory holds, what waits for approval, and each entry's history. */
export function MemoryPanel() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [query, setQuery] = useState('');
  const [showStale, setShowStale] = useState(false);
  const [selected, setSelected] = useState<string>('user');

  useEffect(() => {
    void window.rokura.getWorkspace().then(w => setProjects(w.projects));

    return window.rokura.onWorkspaceChanged(w => setProjects(w.projects));
  }, []);

  const scopes = useMemo(() => scopesOf(projects), [projects]);
  const {entries, pending, error} = useMemoryData(scopes, query, showStale);
  const current =
    scopes.find(s => memoryScopeKey(s.scope) === selected) ?? scopes[0]!;

  const count = (s: Scope) =>
    entries.filter(e => memoryScopeKey(e.scope) === memoryScopeKey(s.scope))
      .length;

  const shown = entries.filter(
    e => memoryScopeKey(e.scope) === memoryScopeKey(current.scope),
  );

  return (
    <>
      {pending.length > 0 && <PendingGroup pending={pending} />}

      <ThreadNotes projects={projects} />

      <div className="flex gap-4">
        <nav
          className="flex w-56 shrink-0 flex-col gap-0.5"
          aria-label="Memory scopes"
        >
          {scopes.map(s => {
            const key = memoryScopeKey(s.scope);

            return (
              <button
                key={key}
                type="button"
                onClick={() => setSelected(key)}
                className={cn(
                  'flex items-center gap-2 rounded-(--radius-control) px-2.5 py-1.5 text-left type-small text-body hover:bg-surface-card',
                  key === memoryScopeKey(current.scope) &&
                    'bg-surface-card text-ink',
                )}
              >
                <span className="min-w-0 flex-1 truncate">{s.label}</span>
                <span className="text-muted-ink tabular-nums">{count(s)}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <div className="flex items-center gap-3">
            <div className="relative flex-1">
              <SearchIcon
                size={14}
                className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-ink"
              />
              <Input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search memory"
                aria-label="Search memory"
                className="pl-8"
                spellCheck={false}
              />
            </div>
            <label className="flex items-center gap-1.5 type-small text-muted-ink">
              <input
                type="checkbox"
                checked={showStale}
                onChange={e => setShowStale(e.target.checked)}
              />
              Stale and expired
            </label>
          </div>

          {error && <p className="type-small text-danger-ink">{error}</p>}

          <AddEntry scope={current.scope} />

          <SettingsGroup>
            <SettingsGroupHead>
              <SettingsGroupTitle>{current.label}</SettingsGroupTitle>
              <SettingsCount>{shown.length}</SettingsCount>
            </SettingsGroupHead>
            <SettingsCard>
              {shown.length === 0 ? (
                <EmptyState
                  title={query ? 'Nothing matches' : 'Nothing remembered yet'}
                  detail="The agent proposes what's worth keeping as it works; you approve each one."
                />
              ) : (
                shown.map(e => <EntryRow key={e.id} entry={e} />)
              )}
            </SettingsCard>
          </SettingsGroup>
        </div>
      </div>
    </>
  );
}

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
 * a line worth keeping beyond the thread can be promoted to long-term memory.
 */
function ThreadNotes({projects}: {projects: Project[]}) {
  const [session, setSession] = useState<{
    projectId: string | null;
    threadId: string | null;
  }>({projectId: null, threadId: null});

  const [notes, setNotes] = useState<string | null>(null);
  const [kept, setKept] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void window.rokura.getSession().then(setSession);

    return window.rokura.onSessionChanged(setSession);
  }, []);

  const {threadId, projectId} = session;

  useEffect(() => {
    if (!threadId) return setNotes(null);
    let live = true;
    const load = () =>
      void window.rokura
        .memoryThreadNotes(threadId)
        .then(n => live && setNotes(n))
        .catch(() => live && setNotes(null));

    load();
    // Observations land after turns; the workspace changes then too.
    const off = window.rokura.onWorkspaceChanged(load);

    return () => {
      live = false;
      off();
    };
  }, [threadId]);

  const project = projects.find(p => p.id === projectId);
  if (!threadId || !notes || project?.memoryOff) return null;
  const projectScope = project ? scopesOf([project])[1]?.scope : undefined;

  const lines = notes
    .split('\n')
    .filter(l => /^\s*[*-]\s/.test(l))
    .map(l => ({key: l, text: noteText(l), sub: /^\s{2,}/.test(l)}))
    .filter(l => l.text);

  const keep = async (key: string, text: string, scope: MemoryScope) => {
    try {
      await window.rokura.memoryApply(scope, {
        kind: 'add',
        fields: {text: text.slice(0, 500), confidence: 'observed'},
      });

      setKept(new Set(kept).add(key));
      setError(null);
    } catch (err) {
      setError(ipcErrorMessage(err));
    }
  };

  return (
    <SettingsGroup>
      <SettingsGroupHead>
        <SettingsGroupTitle>This thread</SettingsGroupTitle>
        <SettingsCount>{lines.length}</SettingsCount>
      </SettingsGroupHead>
      <p className="type-small text-muted-ink">
        What the open thread noted so far. It's forgotten with the thread; keep
        a line to remember it in every thread.
      </p>
      {error && <p className="type-small text-danger-ink">{error}</p>}
      <SettingsCard className="max-h-80 overflow-y-auto">
        {lines.map(l => (
          <ItemRow key={l.key} className={cn(l.sub && 'pl-8')}>
            <ItemText className="flex-1">
              <ItemName className="whitespace-normal font-normal">
                {l.text}
              </ItemName>
            </ItemText>
            {kept.has(l.key) ? (
              <span className="flex shrink-0 items-center gap-1 type-small text-muted-ink">
                <CheckIcon size={12} /> Kept
              </span>
            ) : (
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void keep(l.key, l.text, {kind: 'user'})}
                >
                  Keep for me
                </Button>
                {projectScope && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void keep(l.key, l.text, projectScope)}
                  >
                    Keep for project
                  </Button>
                )}
              </div>
            )}
          </ItemRow>
        ))}
      </SettingsCard>
    </SettingsGroup>
  );
}

function PendingGroup({pending}: {pending: MemoryProposal[]}) {
  return (
    <SettingsGroup>
      <SettingsGroupHead>
        <SettingsGroupTitle>Waiting for you</SettingsGroupTitle>
        <SettingsCount>{pending.length}</SettingsCount>
      </SettingsGroupHead>
      <SettingsCard>
        {pending.map(p => (
          <PendingRow key={p.id} proposal={p} />
        ))}
      </SettingsCard>
    </SettingsGroup>
  );
}

function PendingRow({proposal}: {proposal: MemoryProposal}) {
  const {change} = proposal;
  const original = change.kind === 'remove' ? '' : (change.fields.text ?? '');
  const [text, setText] = useState(original);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);

    try {
      await f();
    } catch (err) {
      setError(ipcErrorMessage(err));
      setBusy(false);
    }
  };

  const approve = () =>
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
    <ItemRow>
      <ItemText className="flex-1">
        {editing ? (
          <Textarea
            value={text}
            onChange={e => setText(e.target.value)}
            rows={2}
          />
        ) : (
          <ItemName className="whitespace-normal">
            {change.kind === 'remove' ? `Forget ${change.entryId}` : text}
          </ItemName>
        )}
        <ItemDetail>
          {scopeLabel(proposal.scope)} · {proposal.source} ·{' '}
          {day(proposal.createdAt)}
          {proposal.reason ? ` · ${proposal.reason}` : ''}
        </ItemDetail>
        {error && <span className="type-caption text-danger-ink">{error}</span>}
      </ItemText>
      <div className="flex shrink-0 items-center gap-1.5">
        {change.kind !== 'remove' && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Edit"
            onClick={() => setEditing(!editing)}
            disabled={busy}
          >
            <PencilIcon size={13} />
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
          onClick={() => void approve()}
          disabled={busy || (change.kind !== 'remove' && !text.trim())}
        >
          <CheckIcon size={12} /> Keep
        </Button>
      </div>
    </ItemRow>
  );
}

function AddEntry({scope}: {scope: MemoryScope}) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const add = async () => {
    if (!text.trim()) return;

    try {
      await window.rokura.memoryApply(scope, {
        kind: 'add',
        fields: {text: text.trim(), confidence: 'observed'},
      });

      setText('');
      setError(null);
    } catch (err) {
      setError(ipcErrorMessage(err));
    }
  };

  return (
    <form
      className="flex flex-col gap-1"
      onSubmit={e => {
        e.preventDefault();
        void add();
      }}
    >
      <div className="flex gap-2">
        <Input
          value={text}
          onChange={e => setText(e.target.value)}
          placeholder={`Add to ${scopeLabel(scope)}…`}
          maxLength={500}
        />
        <Button type="submit" size="sm" disabled={!text.trim()}>
          Add
        </Button>
      </div>
      {error && <span className="type-caption text-danger-ink">{error}</span>}
    </form>
  );
}

function EntryRow({entry}: {entry: MemoryEntry}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(entry.text);
  const [history, setHistory] = useState<MemoryRevision[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (f: () => Promise<unknown>) => {
    try {
      await f();
      setError(null);
    } catch (err) {
      setError(ipcErrorMessage(err));
    }
  };

  const update = (change: Parameters<typeof window.rokura.memoryApply>[1]) =>
    act(() => window.rokura.memoryApply(entry.scope, change));

  // When the row first showed; an entry expiring while the view is open shows as stale on the next visit.
  const [now] = useState(Date.now);
  const stale = entry.status === 'stale' || (entry.expires ?? Infinity) < now;

  return (
    <ItemRow className="flex-col items-stretch gap-1.5">
      <div className="flex items-start gap-2">
        <ItemText className="flex-1">
          {editing ? (
            <Textarea
              value={text}
              onChange={e => setText(e.target.value)}
              rows={2}
            />
          ) : (
            <ItemName
              className={cn(
                'whitespace-normal',
                stale && 'text-muted-ink line-through',
              )}
            >
              {entry.pinned && '📌 '}
              {entry.text}
            </ItemName>
          )}
          <ItemDetail>
            {entry.topic} · {entry.source} · {day(entry.updatedAt)} · v
            {entry.version}
            {entry.confidence === 'inferred' && ' · inferred'}
          </ItemDetail>
          {error && (
            <span className="type-caption text-danger-ink">{error}</span>
          )}
        </ItemText>
        <div className="flex shrink-0 items-center gap-1">
          {editing ? (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setText(entry.text);
                  setEditing(false);
                }}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={!text.trim()}
                onClick={() =>
                  void update({
                    kind: 'update',
                    entryId: entry.id,
                    fields: {text: text.trim()},
                  }).then(() => setEditing(false))
                }
              >
                Save
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void update({
                    kind: 'update',
                    entryId: entry.id,
                    fields: {pinned: !entry.pinned},
                  })
                }
              >
                {entry.pinned ? 'Unpin' : 'Pin'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void update({
                    kind: 'update',
                    entryId: entry.id,
                    fields: {},
                    status: entry.status === 'stale' ? 'active' : 'stale',
                  })
                }
              >
                {entry.status === 'stale' ? 'Restore' : 'Mark stale'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  history
                    ? setHistory(null)
                    : void act(async () =>
                        setHistory(await window.rokura.memoryHistory(entry.id)),
                      )
                }
              >
                History
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Edit"
                onClick={() => setEditing(true)}
              >
                <PencilIcon size={13} />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Forget"
                onClick={() => void update({kind: 'remove', entryId: entry.id})}
              >
                <TrashIcon size={13} />
              </Button>
            </>
          )}
        </div>
      </div>
      {history && (
        <ol className="ml-2 flex flex-col gap-1 border-l border-hairline pl-3">
          {history.map(r => (
            <li
              key={r.version}
              className="flex items-center gap-2 type-caption text-muted-ink"
            >
              <span className="min-w-0 flex-1 truncate">
                v{r.version} · {new Date(r.at).toLocaleString()} · {r.actor}:{' '}
                {r.after ? r.after.text : 'removed'}
              </span>
              {r.version !== entry.version && r.after && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void act(() =>
                      window.rokura.memoryRevert(entry.id, r.version),
                    )
                  }
                >
                  Revert to this
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
    </ItemRow>
  );
}
