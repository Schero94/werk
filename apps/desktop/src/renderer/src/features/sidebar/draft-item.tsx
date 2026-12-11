import type {Project} from '@n8n-loop/protocol/host-api/types';
import {ArchiveIcon} from 'lucide-react';
import {type ReactNode, useEffect, useLayoutEffect, useRef} from 'react';

import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {
  hasDraftContent,
  keptDrafts,
  resetNewThread,
  useDraftAttachmentCount,
  useKeptDraft,
  useKeptDraftAt,
} from '@/features/composer/kept-drafts';
import {segmentsToText} from '@/features/composer/segments';
import {ProjectGlyph} from '@/features/projects';
import {
  closeRows,
  isFreshlyOpened,
  listedBelowDraft,
  openRow,
} from '@/lib/archive';
import {host} from '@/lib/host';
import {dismissNotice, showNotice} from '@/lib/notify';
import {newThreadKey} from '@/lib/places';
import {relativeTime} from '@/lib/relative-time';
import {cn} from '@/lib/utils';

import {
  SidebarAction,
  SidebarLabel,
  SidebarMeta,
  SidebarRow,
  SidebarRowActions,
  SidebarRowMain,
} from './sidebar-parts';
import {threadPlace} from './thread-place';

/**
 * A new thread being shaped in a place: its page's unsent text or attachments, listed above the place's threads so
 * it's one click back to. It shows only while it has text or attachments, until they're cleared, it's archived, or its
 * message is sent. Each place keeps one such page, so a project shows one per worktree (and Local, Cloud) it has one in.
 * On Home it reads like a thread there: its project and where it works under it, and "Draft" where the age goes.
 */
/** A draft's page: its project, and 'local', 'cloud' or the worktree's id. */
export interface DraftPlace {
  project: Project;
  place: string;
}

/** Where a draft's page lives: its worktree (if any) and the machine it runs on. */
function pageOf({project, place}: DraftPlace): {
  worktreeId: string | undefined;
  placement: 'local' | 'cloud';
} {
  const worktree = project.worktrees.find(w => w.id === place);
  const main = place === 'cloud' ? 'cloud' : 'local';

  return {
    worktreeId: worktree?.id,
    placement: worktree ? (worktree.placement ?? 'local') : main,
  };
}

export function DraftItem({
  project,
  place,
  active,
  showProject = false,
  localBranch = null,
  below,
  onOpen,
}: {
  project: Project;
  /** 'local', 'cloud' or the worktree's id. */
  place: string;
  /** Its page is the one open. */
  active: boolean;
  /** Across projects (Home): the project's icon (name on hover), then its place, on the second line. */
  showProject?: boolean;
  /** The branch Local has checked out, which names Local's draft on Home. */
  localBranch?: string | null;
  /** The draft listed right below it, which opens when it's archived while open (before any thread). */
  below?: DraftPlace;
  onOpen?: () => void;
}): ReactNode {
  const {worktreeId, placement} = pageOf({project, place});
  const key = newThreadKey(project.id, worktreeId ?? null, placement);
  const segments = useKeptDraft(key);
  const attachmentCount = useDraftAttachmentCount(key);
  const draftedAt = useKeptDraftAt(key);
  // Its first line stands for it, as a thread's title does.
  const text = segmentsToText(segments ?? [])
    .trim()
    .split('\n')[0]
    ?.trim();

  const row = useRef<HTMLLIElement>(null);

  // Listed only while it has text/chips or pending attachments.
  const listed =
    (segments !== undefined && hasDraftContent(segments)) ||
    attachmentCount > 0;

  const visible = listed;

  // Opening its page brings the row into view, wherever the list was scrolled to.
  useEffect(() => {
    if (active && visible) row.current?.scrollIntoView({block: 'nearest'});
  }, [active, visible]);

  // The row folds open when it flips from hidden to visible (in PlaceGroup / plain ProjectColumn), or when it mounts
  // freshly on Home right as text/attachments are added or after Undo.
  const wasVisible = useRef(visible);
  const freshOnMount = useRef(isFreshlyOpened(key));
  useLayoutEffect(() => {
    const appeared = visible && !wasVisible.current;
    wasVisible.current = visible;
    const animate = appeared || freshOnMount.current;
    freshOnMount.current = false;
    if (!visible || !animate || !row.current) return;

    return openRow(row.current);
  }, [visible, key]);

  if (!visible) return null;

  const attachmentLabel =
    attachmentCount === 1 ? '1 attachment' : `${attachmentCount} attachments`;

  const title = text || (attachmentCount > 0 ? attachmentLabel : 'New thread');

  const where = showProject
    ? threadPlace(
        {worktreeId: worktreeId ?? null, placement},
        project,
        localBranch,
      )
    : null;

  const open = () => {
    onOpen?.();
    void host.newThread(project.id, worktreeId, placement);
  };

  // As archiving a thread does: the open page gives way to the row below it, and Undo brings the text back.
  const archive = async () => {
    const kept = keptDrafts.get(key) ?? [];
    const keptAt = keptDrafts.at(key);
    const wt = worktreeId ?? null;
    const nextThread =
      active && !below
        ? listedBelowDraft(
            showProject
              ? undefined
              : t =>
                  t.projectId === project.id &&
                  (t.worktreeId ?? null) === wt &&
                  (t.placement ?? 'local') === placement,
          )
        : undefined;

    // Fold away before dropping the draft.
    await closeRows([key]);
    resetNewThread(key);

    if (active && below) {
      const next = pageOf(below);
      void host.newThread(below.project.id, next.worktreeId, next.placement);
    } else if (nextThread) void host.openThread(nextThread);

    const id = showNotice({
      tone: 'done',
      title: 'Draft archived',
      lines: text ? [text] : undefined,
      duration: 6000,
      actions: hasDraftContent(kept)
        ? [
            {
              label: 'Undo',
              onClick: () => {
                dismissNotice(id);
                keptDrafts.set(key, kept, keptAt);
                if (active) open();
              },
            },
          ]
        : undefined,
    });
  };

  if (!showProject) {
    return (
      // Inside a project, drafts share the one-line anatomy of `ThreadListRow`: title, quiet "Draft" note (hidden on
      // hover/focus so the archive action doesn't squeeze the title), and the draft's age at the right end.
      <li ref={row} data-archive-row={key} className="scroll-mt-10">
        <SidebarRow active={active}>
          <SidebarRowMain
            className="gap-2 pr-1"
            title={title}
            aria-label={`Draft: ${title}`}
            onClick={open}
          >
            <SidebarLabel>{title}</SidebarLabel>
            <SidebarMeta className="group-hover/row:hidden group-has-[:focus-visible]/row:hidden">
              Draft
            </SidebarMeta>
          </SidebarRowMain>
          {listed && (
            <SidebarRowActions inline>
              <SidebarAction
                onClick={() => void archive()}
                title="Archive draft"
                aria-label="Archive draft"
              >
                <ArchiveIcon size={12} />
              </SidebarAction>
            </SidebarRowActions>
          )}
          {draftedAt !== undefined && (
            <span
              role="presentation"
              className="flex h-full shrink-0 cursor-pointer items-center pr-2 pl-1"
              onClick={open}
            >
              <SidebarMeta>{relativeTime(draftedAt)}</SidebarMeta>
            </span>
          )}
        </SidebarRow>
      </li>
    );
  }

  return (
    // The margin brings the section's caption above it into view too.
    <li ref={row} data-archive-row={key} className="scroll-mt-10">
      <div
        data-active={active || undefined}
        className={cn(
          'group/row relative flex items-center rounded-(--radius-sm) transition-[background-color] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover',
          active && 'selected bg-selected hover:bg-selected',
        )}
      >
        <button
          type="button"
          onClick={open}
          title={title}
          aria-label={`Draft: ${title}`}
          className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 py-[7px] pr-1 pl-2 text-left outline-none focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span
              className={cn(
                'truncate type-small',
                active ? 'text-ink' : 'text-prose',
              )}
            >
              {title}
            </span>
            {showProject ? (
              <span className="flex min-w-0 items-center gap-1.5 type-caption">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <span
                        className="inline-flex shrink-0 items-center justify-center rounded-[4px] text-muted-soft"
                        aria-label={project.name}
                      />
                    }
                  >
                    <ProjectGlyph icon={project.icon} size={12} />
                  </TooltipTrigger>
                  <TooltipContent side="top" sideOffset={5}>
                    {project.name}
                  </TooltipContent>
                </Tooltip>
                {where && (
                  <>
                    <span aria-hidden className="shrink-0 text-muted-soft">
                      ·
                    </span>
                    <span className="flex min-w-0 items-center gap-1 text-muted-soft">
                      <span className="flex shrink-0">{where.icon}</span>
                      <span className="truncate font-mono text-[11px] tracking-[0.01em]">
                        {where.label}
                      </span>
                    </span>
                  </>
                )}
              </span>
            ) : (
              <span className="type-caption text-muted-soft">Draft</span>
            )}
          </span>
        </button>
        <span className="flex shrink-0 items-center gap-1.5 pr-2">
          {/* Archiving resets the page: its text and attachments go, and an open page gives way to the next row. */}
          {listed && (
            <span className="sr-only group-hover/row:not-sr-only group-has-[:focus-visible]/row:not-sr-only">
              <SidebarAction
                onClick={() => void archive()}
                title="Archive draft"
                aria-label="Archive draft"
              >
                <ArchiveIcon size={12} />
              </SidebarAction>
            </span>
          )}
          {/* On Home the second line says where, so "Draft" takes the age's place; inside a project, the age goes here like a thread's. */}
          {showProject ? (
            <span className="type-caption text-muted-soft">Draft</span>
          ) : (
            draftedAt !== undefined && (
              <span className="type-caption text-muted-soft tabular-nums dark:text-[color-mix(in_oklch,var(--color-muted-soft)_90%,var(--color-floor))]">
                {relativeTime(draftedAt)}
              </span>
            )
          )}
        </span>
      </div>
    </li>
  );
}
