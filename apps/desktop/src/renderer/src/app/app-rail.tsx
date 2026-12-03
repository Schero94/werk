import type {
  BotFace as BotFaceId,
  BotShape,
} from '@n8n-loop/protocol/host-api/bots';
import type {Project, ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {BotIcon, OrbitIcon} from 'lucide-react';
import {useState, type ComponentProps, type ReactNode} from 'react';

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

import {RailAccountButton} from './rail-account';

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

type RailMode = 'projects' | 'bots';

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
 * The app's first layer, left of the column: a vertical Projects/Bots mode pill at the top, then the active mode's
 * items (every project as its icon or every bot as its face, plus a button to add one), then Memory and Settings at
 * the foot. Picking Projects or Bots switches the mode and what the column lists; while on Memory or Settings the rail
 * keeps whichever mode was active before. Labels show as tooltips. It stays when the column is hidden.
 */
export function AppRail({
  view,
  projects,
  threadsByProject,
  memorySuggestions,
  creatingProject,
  onHome,
  onProject,
  onNewProject,
  onBots,
  botsNeed,
  bots,
  onBot,
  onNewBot,
  onMemory,
  onSettings,
  onAccountSettings,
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
  onNewProject: () => void;
  onBots: () => void;
  /** What the bots' conversations need, for the Bots pill segment's dot while in Projects mode. */
  botsNeed?: ReturnType<typeof sideNeed>;
  /** Listed in place of the projects while in Bots mode. */
  bots?: readonly RailBot[];
  onBot: (id: string) => void;
  onNewBot: () => void;
  onMemory: () => void;
  onSettings: () => void;
  onAccountSettings: () => void;
}) {
  const share = useBranding() === 'share';
  // Projects reorder by dragging their icons, as they did in the sidebar; Alt+Shift+Up/Down on a focused one too.
  const sort = useProjectSort(
    projects.map(p => p.id),
    moveProject,
  );

  const byId = new Map(projects.map(p => [p.id, p]));
  const showingBots = view.kind === 'bots';
  const railBots = bots ?? [];

  // Remember the last active mode while visiting Memory, Settings or other pages so the rail stays stable.
  const derivedMode: RailMode | null =
    view.kind === 'bots'
      ? 'bots'
      : view.kind === 'home' || view.kind === 'project'
        ? 'projects'
        : null;

  const [lastMode, setLastMode] = useState<RailMode>(derivedMode ?? 'projects');
  if (derivedMode && derivedMode !== lastMode) setLastMode(derivedMode);
  const mode: RailMode = derivedMode ?? lastMode;

  // Every project's threads together, for the Projects pill segment's dot only while in Bots mode.
  const projectsNeed =
    mode === 'bots'
      ? sideNeed(projects.flatMap(p => threadsByProject.get(p.id) ?? []))
      : null;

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
      <div
        role="tablist"
        aria-label="Mode"
        aria-orientation="vertical"
        className="flex flex-col items-center gap-0.5 rounded-[11px] border border-hairline-soft bg-[color-mix(in_oklab,var(--color-floor),var(--color-ink)_4%)] p-[3px]"
      >
        <PillSegment
          label="Workspaces"
          active={mode === 'projects'}
          dot={projectsNeed?.dot ?? null}
          status={projectsNeed?.text}
          onClick={onHome}
        >
          <OrbitIcon size={16} />
        </PillSegment>
        <PillSegment
          label="Bots"
          active={mode === 'bots'}
          dot={mode === 'projects' ? (botsNeed?.dot ?? null) : null}
          status={mode === 'projects' ? botsNeed?.text : undefined}
          onClick={onBots}
        >
          <BotIcon size={16} />
        </PillSegment>
      </div>
      <span aria-hidden className="my-2.5 h-px w-5.5 shrink-0 bg-hairline" />
      {/* Projects or bots scroll on their own when there are more than fit, so the foot stays put. */}
      {mode === 'bots' ? (
        <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-x-hidden overflow-y-auto pb-1 [scrollbar-width:none]">
          {railBots.map(b => {
            const need = sideNeed(b.thread ? [b.thread] : []);
            const active = showingBots && view.botId === b.id;

            return (
              <div key={b.id} className="relative">
                {active && <ActiveBar />}
                <RailButton
                  label={b.name}
                  status={need?.text}
                  active={active}
                  onClick={() => onBot(b.id)}
                  dot={need?.dot ?? null}
                  cutout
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
          <RailButton
            label="New bot"
            active={showingBots && view.creating}
            onClick={onNewBot}
          >
            <PlusIcon size={16} />
          </RailButton>
        </div>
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
                    tile
                    onClick={() => onProject(id)}
                    dot={need?.dot ?? null}
                  >
                    <ProjectTile icon={p.icon} size={28} active={active} />
                  </RailButton>
                </div>
              );
            })}
          </div>
          <RailButton
            label="New workspace"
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
        <RailAccountButton onOpenAccountSettings={onAccountSettings} />
      </div>
    </nav>
  );
}

/** One half of the top Projects/Bots mode pill. */
function PillSegment({
  active,
  label,
  status,
  dot,
  onClick,
  children,
}: {
  active: boolean;
  label: string;
  status?: string;
  dot?: string | null;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={status ? `${label} · ${status}` : label}
            onClick={onClick}
            className={cn(
              'relative flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-muted-soft outline-none transition-[background-color,color,box-shadow] duration-(--duration-fast) ease-(--ease-out) hover:bg-[color-mix(in_oklab,var(--color-floor-hover),var(--color-ink)_7%)] hover:text-ink focus-visible:outline-2 focus-visible:outline-focus-ring',
              active &&
                'bg-[color-mix(in_oklab,var(--color-surface),var(--color-ink)_9%)] text-ink shadow-(--shadow-card-edge) hover:bg-[color-mix(in_oklab,var(--color-surface),var(--color-ink)_13%)]',
            )}
          />
        }
      >
        {children}
        {dot && (
          <span aria-hidden className="absolute top-1 right-1 flex">
            <span className={dot} />
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent
        side="right"
        sideOffset={10}
        className="flex-col items-start gap-0.5 text-left"
      >
        <span>{label}</span>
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
  tile = false,
  label,
  status,
  shortcut,
  dot,
  cutout = false,
  children,
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'children'> & {
  active: boolean;
  /** The child already draws its own elevated tile and active highlight, so skip the button's outer halo. */
  tile?: boolean;
  label: string;
  /** Optional secondary status line shown under the label in the tooltip. */
  status?: string;
  shortcut?: string;
  /** One of NEED_DOT's classes, drawn in the top right corner. */
  dot?: string | null;
  /** Rings the dot in the floor's colour, a gap that sets it apart from an icon that reaches the corner, like a bot's face. */
  cutout?: boolean;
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
              'relative flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-[9px] text-muted-ink outline-none transition-[background-color,color,box-shadow,transform] duration-(--duration-fast) ease-(--ease-out) focus-visible:outline-3 focus-visible:outline-focus-ring focus-visible:outline-solid',
              tile
                ? 'hover:scale-[1.04]'
                : cn(
                    'hover:bg-[color-mix(in_oklab,var(--color-floor-hover),var(--color-ink)_7%)] hover:text-ink',
                    active &&
                      'bg-[color-mix(in_oklab,var(--color-surface),var(--color-ink)_9%)] text-ink shadow-(--shadow-card-edge) hover:bg-[color-mix(in_oklab,var(--color-surface),var(--color-ink)_13%)]',
                  ),
              className,
            )}
            {...props}
          />
        }
      >
        {children}
        {dot && (
          <span
            aria-hidden
            className={cn(
              'absolute flex',
              tile ? 'top-0.5 right-0.5' : 'top-1.5 right-1.5',
            )}
          >
            <span
              className={cn(dot, (tile || cutout) && 'ring-2 ring-floor')}
            />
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
