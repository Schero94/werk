import {
  ARTIFACT_KIND_LABEL,
  type ArtifactKind,
  type ThreadArtifact,
} from '@rokura/protocol/host-api/artifacts';
import {FileTextIcon, SearchIcon} from 'lucide-react';
import {type KeyboardEvent, type ReactNode, useEffect, useState} from 'react';

import {TerminalIcon} from '@/components/icons';
import {ArtifactIcon} from '@/features/artifacts';
import {host} from '@/lib/host';

/** One of the thread's artifacts, as the page lists it. */
export interface ArtifactChoice {
  group: string;
  title: string;
  kind: ArtifactKind;
  versions: number;
}

/** A browser or file tab open in the thread. */
export interface OpenTabChoice {
  id: string;
  title: string;
  kind: ArtifactKind;
}

/** Kinds that are coming: listed so the palette shows where it's going, but not selectable yet. */
const SOON = [
  {key: 'file', icon: <FileTextIcon size={16} />, title: 'Open file'},
];

const ROW =
  'flex w-full cursor-pointer items-center gap-3 rounded-(--radius-sm) px-3 py-2 text-left outline-none transition-colors duration-(--duration-fast)';

/**
 * Everything that can open beside the conversation, on one page: a new terminal in any of the project's folders, and
 * every artifact the thread has shown, open or not.
 */
export function NewArtifactPage({
  projectId,
  threadId,
  openTabs,
  onOpenTab,
  onOpenOther,
  folders,
  artifacts,
  onNewTerminal,
  onNewBrowser,
  onOpenArtifact,
}: {
  projectId: string | null;
  threadId: string | null;
  openTabs: OpenTabChoice[];
  onOpenTab: (id: string) => void;
  /** Opens another thread of the project, and its artifact there. */
  onOpenOther: (threadId: string, group: string) => void;
  folders: string[];
  artifacts: ArtifactChoice[];
  /** Absent when the host can't run terminals. */
  onNewTerminal?: (folderIndex: number) => void;
  /** Absent when the host has no built-in browser, or the thread isn't saved yet. */
  onNewBrowser?: () => void;
  onOpenArtifact: (group: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [others, setOthers] = useState<ThreadArtifact[]>([]);
  useEffect(() => {
    if (!projectId) return;
    let live = true;
    host
      .listProjectArtifacts(projectId, threadId)
      .then(list => live && setOthers(list))
      .catch(() => undefined);

    return () => {
      live = false;
    };
  }, [projectId, threadId]);

  const q = query.trim().toLowerCase();
  const matches = (s: string) => s.toLowerCase().includes(q);

  // Folders are addressed by position, and names can repeat.
  const create: Item[] = onNewTerminal
    ? (folders.length <= 1 ? [null] : folders).map((name, i) => ({
        key: `terminal:${i}`,
        icon: <TerminalIcon size={16} />,
        title: name ? `New terminal in ${name}` : 'New terminal',
        note: '',
        run: () => onNewTerminal(i),
      }))
    : [];

  if (onNewBrowser)
    create.push({
      key: 'browser',
      icon: <ArtifactIcon kind="browser" size={16} />,
      title: 'New browser',
      note: '',
      run: onNewBrowser,
    });
  const tabs: Item[] = openTabs.map(t => ({
    key: t.id,
    icon: <ArtifactIcon kind={t.kind} size={16} />,
    title: t.title,
    note: `${ARTIFACT_KIND_LABEL[t.kind]} · open`,
    run: () => onOpenTab(t.id),
  }));

  const existing: Item[] = artifacts.map(a => ({
    key: a.group,
    icon: <ArtifactIcon kind={a.kind} size={16} />,
    title: a.title,
    note: `${ARTIFACT_KIND_LABEL[a.kind]}${a.versions > 1 ? ` · ${a.versions} versions` : ''}`,
    run: () => onOpenArtifact(a.group),
  }));

  const elsewhere: Item[] = others.map(a => ({
    key: `${a.threadId}:${a.group}`,
    icon: <ArtifactIcon kind={a.kind} size={16} />,
    title: a.title,
    note: `${ARTIFACT_KIND_LABEL[a.kind]} · ${a.threadTitle}`,
    run: () => onOpenOther(a.threadId, a.group),
  }));

  const found = (i: Item) => matches(i.title) || matches(i.note);

  const shownCreate = create.filter(i => matches(i.title));
  const shownExisting = [...tabs, ...existing].filter(found);
  const shownElsewhere = elsewhere.filter(found);

  const shownSoon = SOON.filter(s => matches(s.title));
  const all = [...shownCreate, ...shownExisting, ...shownElsewhere];
  const current = Math.min(active, all.length - 1);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((current + step + all.length) % Math.max(all.length, 1));
    } else if (e.key === 'Enter') {
      all[current]?.run();
    }
  };

  const render = (items: Item[], offset: number) =>
    items.map((item, i) => (
      <Row
        key={item.key}
        item={item}
        active={offset + i === current}
        onHover={() => setActive(offset + i)}
      />
    ));

  return (
    <div className="mx-auto max-w-[640px] px-6 pt-10 pb-16 text-[14px] text-ink">
      <div className="mb-4 flex items-center gap-2 border-b border-hairline px-3 pb-3">
        <SearchIcon size={16} className="shrink-0 text-muted-soft" />
        <input
          autoFocus
          value={query}
          onChange={e => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          placeholder="Open a terminal or artefact…"
          className="flex-1 bg-transparent outline-none placeholder:text-muted-soft"
        />
      </div>

      {shownCreate.length + shownSoon.length > 0 && (
        <Section title="New">
          {render(shownCreate, 0)}
          {shownSoon.map(s => (
            <div
              key={s.key}
              aria-disabled
              className={`${ROW} cursor-default text-muted-soft`}
            >
              <span className="shrink-0">{s.icon}</span>
              <span className="min-w-0 flex-1 truncate">{s.title}</span>
              <span className="shrink-0 rounded-full bg-surface-soft px-1.5 py-px text-[11px]">
                Soon
              </span>
            </div>
          ))}
        </Section>
      )}
      {(shownExisting.length > 0 || !q) && (
        <Section title="In this thread">
          {shownExisting.length > 0 ? (
            render(shownExisting, shownCreate.length)
          ) : (
            <p className="px-3 py-2 text-muted-soft">
              No previews, canvases or tabs in this thread yet.
            </p>
          )}
        </Section>
      )}
      {shownElsewhere.length > 0 && (
        <Section title="Other threads">
          {render(shownElsewhere, shownCreate.length + shownExisting.length)}
        </Section>
      )}
      {q && all.length + shownSoon.length === 0 && (
        <p className="px-3 py-2 text-muted-ink">Nothing matches.</p>
      )}
    </div>
  );
}

function Section({title, children}: {title: string; children: ReactNode}) {
  return (
    <section className="mb-4">
      <h2 className="mb-1 px-3 type-caption font-medium text-muted-soft">
        {title}
      </h2>
      {children}
    </section>
  );
}

interface Item {
  key: string;
  icon: ReactNode;
  title: string;
  note: string;
  run: () => void;
}

function Row({
  item,
  active,
  onHover,
}: {
  item: Item;
  active: boolean;
  onHover: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      className={`${ROW} ${active ? 'bg-surface-soft' : ''}`}
      onMouseMove={onHover}
      onClick={item.run}
    >
      <span className="shrink-0 text-muted-ink">{item.icon}</span>
      <span className="min-w-0 flex-1 truncate">{item.title}</span>
      {active ? (
        <kbd className="shrink-0 font-sans text-[12px] text-muted-soft">↵</kbd>
      ) : (
        <span className="shrink-0 text-muted-soft">{item.note}</span>
      )}
    </button>
  );
}
