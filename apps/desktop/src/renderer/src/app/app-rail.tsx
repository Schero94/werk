import type {
  BotFace as BotFaceId,
  BotShape,
} from '@n8n-loop/protocol/host-api/bots';
import type {Project, ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {BotIcon, FoldersIcon, SearchIcon} from 'lucide-react';
import type {ComponentProps, ReactNode} from 'react';

import {BrainIcon, PlusIcon, SettingsIcon} from '@/components/icons';
import {Logo} from '@/components/logo';
import {ShareLogo} from '@/components/share-logo';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {BotFace, moodOf} from '@/features/bots';
import {ProjectTile} from '@/features/projects';
import {NEED_DOT, sideNeed, useProjectSort} from '@/features/sidebar';
import {useBranding} from '@/lib/branding';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

/**
 * What the rail marks as current: a place in the app, or the project or bot in front. Under Bots, `botId` is the bot
 * whose conversation or settings are open, null on a new bot.
 */
export type RailView =
  | {kind: 'home'}
  | {kind: 'project'; projectId: string}
  | {kind: 'bots'; botId: string | null; creating: boolean}
  | {kind: 'memory'}
  | {kind: 'settings'}
  | {kind: 'none'};

const moveProject = (id: string, index: number) =>
  void host.moveProject(id, index);

/** A bot as the rail shows it: its face, and its conversation for its mood and the dot that says what it needs. */
export interface RailBot {
  id: string;
  name: string;
  face: BotFaceId | undefined;
  shape: BotShape | undefined;
  thread: ThreadSummary | undefined;
}

/**
 * The app's first layer, left of the column: Projects, Bots and Find, then every project as its icon with a button to
 * add one, then Memory and Settings at the foot. Picking Projects, a project or Bots sets what the column lists. The
 * project icons show only under Projects; under Bots the column lists the bots, and the rail lists the bots' faces
 * itself only while the column is hidden. The rest open their pages. Labels show as tooltips. It stays when the column is hidden.
 */
export function AppRail({
  view,
  projects,
  threadsByProject,
  memorySuggestions,
  creatingProject,
  onHome,
  onProject,
  onFind,
  onNewProject,
  onBots,
  botsNeed,
  bots,
  onBot,
  onNewBot,
  onMemory,
  onSettings,
}: {
  view: RailView;
  projects: readonly Project[];
  /** Each project's listed threads, for the dot that says what they need. */
  threadsByProject: ReadonlyMap<string, ThreadSummary[]>;
  /** Memory suggestions waiting for the user, for the Memory button's dot. */
  memorySuggestions: number;
  creatingProject: boolean;
  onHome: () => void;
  onProject: (id: string) => void;
  onFind: () => void;
  onNewProject: () => void;
  onBots: () => void;
  /** What the bots' conversations need, for the button's dot. */
  botsNeed?: ReturnType<typeof sideNeed>;
  /** Listed in place of the projects while Bots is picked and the column, which lists them otherwise, is hidden. */
  bots?: readonly RailBot[];
  onBot: (id: string) => void;
  onNewBot: () => void;
  onMemory: () => void;
  onSettings: () => void;
}) {
  const share = useBranding() === 'share';
  // Projects reorder by dragging their icons, as they did in the sidebar; Alt+Shift+Up/Down on a focused one too.
  const sort = useProjectSort(
    projects.map(p => p.id),
    moveProject,
  );

  const byId = new Map(projects.map(p => [p.id, p]));
  const showingBots = view.kind === 'bots';
  // The project icons belong to Projects: listed on its home, a project, or a page opened from them (usage, the project
  // editor), and left out under Bots, Memory and Settings.
  const showingProjects =
    view.kind === 'home' || view.kind === 'project' || view.kind === 'none';

  // Every project's threads together, for the Projects button's dot, only while the icons and their own dots are out.
  const projectsNeed = showingProjects
    ? null
    : sideNeed(projects.flatMap(p => threadsByProject.get(p.id) ?? []));

  return (
    // Transparent so the window shows through; the shorthand also clears any image layers a theme gives [data-chrome].
    <nav
      data-chrome="rail"
      aria-label="Sections"
      className="flex w-14 shrink-0 flex-col items-center pt-1.5 pb-3 [background:transparent]"
    >
      <span className="mb-2 flex h-9 items-center justify-center select-none">
        {share ? <ShareLogo size={18} /> : <Logo size={15} />}
      </span>
      <div className="flex flex-col items-center gap-1">
        <RailButton
          label="Projects"
          status={projectsNeed?.text}
          active={view.kind === 'home'}
          onClick={onHome}
          dot={projectsNeed?.dot ?? null}
        >
          <FoldersIcon size={17} />
        </RailButton>
        <RailButton
          label="Bots"
          status={botsNeed?.text}
          active={
            showingBots && (!bots || (view.botId === null && !view.creating))
          }
          onClick={onBots}
          dot={botsNeed?.dot ?? null}
        >
          <BotIcon size={17} />
        </RailButton>
        <RailButton label="Find" shortcut="⌘K" active={false} onClick={onFind}>
          <SearchIcon size={17} />
        </RailButton>
      </div>
      <span aria-hidden className="my-2.5 h-px w-5.5 shrink-0 bg-hairline" />
      {/* Projects or bots scroll on their own when there are more than fit, so the foot stays put. */}
      {showingBots && bots ? (
        <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-x-hidden overflow-y-auto pb-1 [scrollbar-width:none]">
          {bots.map(b => {
            const need = sideNeed(b.thread ? [b.thread] : []);
            const active = view.botId === b.id;

            return (
              <div key={b.id} className="relative">
                {active && <ActiveBar />}
                <RailButton
                  label={b.name}
                  status={need?.text}
                  active={active}
                  onClick={() => onBot(b.id)}
                  dot={need?.dot ?? null}
                >
                  <BotFace
                    face={b.face}
                    shape={b.shape}
                    size={26}
                    mood={moodOf(b.thread)}
                    seed={b.id}
                  />
                </RailButton>
              </div>
            );
          })}
          <RailButton label="New bot" active={view.creating} onClick={onNewBot}>
            <PlusIcon size={16} />
          </RailButton>
        </div>
      ) : !showingProjects ? (
        <div className="flex-1" />
      ) : (
        <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-x-hidden overflow-y-auto pb-1 [scrollbar-width:none]">
          <div
            className={cn(
              'relative flex flex-col items-center gap-1',
              sort.dragging && '[&_*]:pointer-events-none',
            )}
          >
            {sort.order.map(id => {
              const p = byId.get(id);
              if (!p) return null;
              const need = sideNeed(threadsByProject.get(id) ?? []);
              const active = view.kind === 'project' && view.projectId === id;

              return (
                <div
                  key={id}
                  ref={sort.ref(id)}
                  style={sort.styleFor(id)}
                  className="relative"
                  onPointerDown={e => sort.onPointerDown(id, e)}
                  onKeyDown={e => {
                    if (!e.altKey || !e.shiftKey) return;

                    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                      e.preventDefault();
                      sort.moveBy(id, e.key === 'ArrowUp' ? -1 : 1);
                    }
                  }}
                >
                  {active && <ActiveBar />}
                  <RailButton
                    label={p.name}
                    status={need?.text}
                    active={active}
                    onClick={() => onProject(id)}
                    dot={need?.dot ?? null}
                  >
                    <ProjectTile icon={p.icon} size={26} />
                  </RailButton>
                </div>
              );
            })}
          </div>
          <RailButton
            label="New project"
            active={creatingProject}
            onClick={onNewProject}
          >
            <PlusIcon size={16} />
          </RailButton>
        </div>
      )}
      <div className="flex flex-col items-center gap-1 pt-2">
        <RailButton
          label="Memory"
          status={
            memorySuggestions
              ? `${memorySuggestions} suggestion${memorySuggestions === 1 ? '' : 's'}`
              : undefined
          }
          active={view.kind === 'memory'}
          onClick={onMemory}
          dot={memorySuggestions ? NEED_DOT.waiting : null}
        >
          <BrainIcon size={17} />
        </RailButton>
        <RailButton
          label="Settings"
          active={view.kind === 'settings'}
          onClick={onSettings}
        >
          <SettingsIcon size={17} />
        </RailButton>
      </div>
    </nav>
  );
}

/** The open project or bot gets a short bar at the rail's edge, so it reads as the column's subject. */
function ActiveBar() {
  return (
    <span
      aria-hidden
      className="absolute top-2 bottom-2 -left-2.5 w-[3px] rounded-r-[3px] bg-ink/70"
    />
  );
}

/**
 * A rail item: its icon on a tile that lifts off the floor when it's the current one, its name in a tooltip to the
 * right, and an optional dot in its corner for what needs you there.
 */
function RailButton({
  active,
  label,
  status,
  shortcut,
  dot,
  children,
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'children'> & {
  active: boolean;
  label: string;
  /** Optional secondary status line shown under the label in the tooltip. */
  status?: string;
  shortcut?: string;
  /** One of NEED_DOT's classes, drawn in the top right corner. */
  dot?: string | null;
  children: ReactNode;
}) {
  const ariaLabel = status ? `${label} · ${status}` : label;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={ariaLabel}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'relative flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-[9px] text-muted-ink outline-none transition-[background-color,color,box-shadow] duration-(--duration-fast) ease-(--ease-out) hover:bg-[color-mix(in_oklab,var(--color-floor-hover),var(--color-ink)_7%)] hover:text-ink focus-visible:outline-3 focus-visible:outline-focus-ring focus-visible:outline-solid',
              active &&
                'bg-[color-mix(in_oklab,var(--color-surface),var(--color-ink)_9%)] text-ink shadow-(--shadow-card-edge) hover:bg-[color-mix(in_oklab,var(--color-surface),var(--color-ink)_13%)]',
              className,
            )}
            {...props}
          />
        }
      >
        {children}
        {dot && (
          <span aria-hidden className="absolute top-1.5 right-1.5 flex">
            <span className={dot} />
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent
        side="right"
        sideOffset={8}
        className="flex-col items-start gap-0.5 text-left"
      >
        <div className="flex items-center gap-2">
          <span>{label}</span>
          {shortcut && (
            <kbd className="rounded-[3px] border border-hairline-soft bg-surface-card px-1 py-px font-mono text-[10px] leading-3.5 font-normal text-muted-soft">
              {shortcut}
            </kbd>
          )}
        </div>
        {status && (
          <div className="flex items-center gap-1.5 text-[11px] leading-3.5 font-normal text-muted-soft">
            {dot && <span aria-hidden className={cn('shrink-0', dot)} />}
            <span>{status}</span>
          </div>
        )}
      </TooltipContent>
    </Tooltip>
  );
}
