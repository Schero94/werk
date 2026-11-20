import {
  ARTIFACT_KIND_LABEL,
  type ArtifactKind,
} from '@n8n-loop/protocol/host-api/artifacts';
import type {ToolTab} from '@n8n-loop/protocol/host-api/types';
import {MessageSquareIcon} from 'lucide-react';
import {type ReactNode, useState} from 'react';

import {PlusIcon, TerminalIcon, XIcon} from '@/components/icons';
import {ArtifactIcon} from '@/features/artifacts';
import {cn} from '@/lib/utils';

import {RenameField} from './tab-path';

/** A thread's artifact open in a tab. */
export interface ArtifactTabItem {
  id: string;
  title: string;
  kind: ArtifactKind;
}

interface StripTab {
  id: string;
  title: string;
  icon: ReactNode;
  note: string;
  /** Tool tabs can be renamed; artifacts take their title from the thread. */
  renamable: boolean;
}

/** The strip's bottom line, drawn by everything but the tab in front, which stays open to the page below. */
const LINE = 'shadow-[inset_0_-1px_0_var(--color-hairline-soft)]';

const TAB =
  'group/tab relative flex h-full max-w-[200px] min-w-0 shrink-0 cursor-pointer items-center gap-1.5 border-r border-hairline-soft px-3 type-small outline-none transition-colors duration-(--duration-fast) ease-(--ease-out) focus-visible:text-ink [&_svg]:shrink-0';

/**
 * What the thread has open, as tabs along the top of the page: the chat first, then its artifacts, files,
 * commands, pages and terminals, and a page of the conversation (Context, Code Review, …) while one shows. The title
 * bar says where you are; this says what you're looking at.
 */
export function TabStrip({
  artifacts,
  tabs,
  activeId,
  subpage,
  onSelect,
  onNewArtifact,
  onRename,
  onClose,
}: {
  artifacts: ArtifactTabItem[];
  tabs: ToolTab[];
  /** The artifact or tool tab in front, or null for the conversation. */
  activeId: string | null;
  /** A page of the conversation that's open, e.g. Context; it shows as a tab of its own until closed. */
  subpage: {label: string; icon: ReactNode; close: () => void} | null;
  onSelect: (id: string | null) => void;
  onNewArtifact: () => void;
  onRename: (id: string, title: string) => void;
  onClose: (id: string) => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const items: StripTab[] = [
    ...artifacts.map(a => ({
      id: a.id,
      title: a.title,
      note: ARTIFACT_KIND_LABEL[a.kind],
      icon: <ArtifactIcon kind={a.kind} size={14} />,
      renamable: false,
    })),
    ...tabs.map(t => ({
      id: t.id,
      title: t.title,
      note: 'Terminal',
      icon: <TerminalIcon size={14} />,
      renamable: true,
    })),
  ];

  const active = items.find(i => i.id === activeId) ?? null;
  const onConversation = !active && !subpage;

  /** Back to the conversation, from whatever covers it. */
  const toConversation = () => {
    if (active) onSelect(null);
    subpage?.close();
  };

  return (
    <div
      role="tablist"
      aria-label="Open in this thread"
      className="flex h-9 shrink-0 items-stretch overflow-x-auto [scrollbar-width:none] [background:var(--color-canvas)]"
    >
      <Tab
        selected={onConversation}
        title="Chat"
        icon={<MessageSquareIcon size={14} />}
        onSelect={toConversation}
      />
      {items.map(i =>
        renaming === i.id ? (
          <div key={i.id} className={cn(TAB, 'px-1.5')}>
            <RenameField
              initial={i.title}
              onDone={title => {
                setRenaming(null);
                if (title && title !== i.title) onRename(i.id, title);
              }}
            />
          </div>
        ) : (
          <Tab
            key={i.id}
            selected={i === active}
            title={i.title}
            note={i.note}
            icon={i.icon}
            onSelect={() => {
              subpage?.close();
              onSelect(i.id);
            }}
            onRename={i.renamable ? () => setRenaming(i.id) : undefined}
            onClose={() => onClose(i.id)}
          />
        ),
      )}
      {subpage && (
        <Tab
          selected={!active}
          title={subpage.label}
          icon={subpage.icon}
          onSelect={() => active && onSelect(null)}
          onClose={subpage.close}
        />
      )}
      <button
        type="button"
        aria-label="New artefact"
        title="New artefact"
        onClick={onNewArtifact}
        className={cn(
          'grid w-9 shrink-0 cursor-pointer place-items-center text-muted-ink outline-none transition-colors duration-(--duration-fast) hover:bg-floor-hover hover:text-ink focus-visible:bg-floor-hover',
          LINE,
        )}
      >
        <PlusIcon size={14} />
      </button>
      <div className={cn('flex-1', LINE)} />
    </div>
  );
}

/** One tab: in front it joins the page below it; behind it, the close button shows on hover. */
function Tab({
  selected,
  title,
  note,
  icon,
  onSelect,
  onRename,
  onClose,
}: {
  selected: boolean;
  title: string;
  note?: string;
  icon: ReactNode;
  onSelect: () => void;
  onRename?: () => void;
  onClose?: () => void;
}) {
  return (
    <div
      role="tab"
      tabIndex={0}
      aria-selected={selected}
      aria-label={title}
      title={[
        note ? `${title} · ${note}` : title,
        onRename && 'Double-click to rename.',
      ]
        .filter(Boolean)
        .join('\n')}
      onClick={onSelect}
      onDoubleClick={onRename}
      // Middle-click closes, as in a browser.
      onAuxClick={e => {
        if (e.button === 1 && onClose) {
          e.preventDefault();
          onClose();
        }
      }}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className={cn(
        TAB,
        onClose && 'pr-1.5',
        selected
          ? 'font-medium text-ink [background:var(--color-surface)]'
          : cn('text-muted-ink hover:bg-floor-hover hover:text-ink', LINE),
      )}
    >
      {icon}
      <span className="truncate">{title}</span>
      {onClose && (
        <button
          type="button"
          aria-label={`Close ${title}`}
          title={`Close ${title}`}
          onClick={e => {
            e.stopPropagation();
            onClose();
          }}
          className={cn(
            'ml-0.5 grid size-5 shrink-0 cursor-pointer place-items-center rounded-(--radius-sm) text-muted-soft outline-none hover:bg-floor-hover hover:text-ink focus-visible:opacity-100',
            !selected && 'opacity-0 group-hover/tab:opacity-100',
          )}
        >
          <XIcon size={12} />
        </button>
      )}
    </div>
  );
}
