import type {Project, ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {
  BotIcon,
  CalendarClockIcon,
  HouseIcon,
  InboxIcon,
  SearchIcon,
} from 'lucide-react';
import type {ComponentProps, ReactNode} from 'react';

import {BrainIcon, PlusIcon, SettingsIcon} from '@/components/icons';
import {Logo} from '@/components/logo';
import {ShareLogo} from '@/components/share-logo';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {ProjectTile} from '@/features/projects';
import {NEED_DOT, sideNeed, useProjectSort} from '@/features/sidebar';
import {useBranding} from '@/lib/branding';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

/** What the rail marks as current: a place in the app, or the project the column shows. */
export type RailView =
  | {kind: 'home'}
  | {kind: 'project'; projectId: string}
  | {kind: 'inbox'}
  | {kind: 'automations'}
  | {kind: 'bots'}
  | {kind: 'memory'}
  | {kind: 'settings'}
  | {kind: 'none'};

const moveProject = (id: string, index: number) =>
  void host.moveProject(id, index);

/**
 * The app's first layer, left of the project column: Home, the Inbox and Find, then every project as its icon, then
 * Automations, Memory and Settings at the foot. Picking Home or a project sets what the column lists; the rest open
 * their pages. Labels show as tooltips. It stays when the column is hidden.
 */
export function AppRail({
  view,
  projects,
  threadsByProject,
  inbox,
  creatingProject,
  onHome,
  onProject,
  onInbox,
  onFind,
  onNewProject,
  onAutomations,
  onBots,
  botsNeed,
  onMemory,
  onSettings,
}: {
  view: RailView;
  projects: readonly Project[];
  /** Each project's listed threads, for the dot that says what they need. */
  threadsByProject: ReadonlyMap<string, ThreadSummary[]>;
  inbox: {unread: number; waiting: number};
  creatingProject: boolean;
  onHome: () => void;
  onProject: (id: string) => void;
  onInbox: () => void;
  onFind: () => void;
  onNewProject: () => void;
  /** Absent when Bots have taken their place and there are none to come back to, which hides the button. */
  onAutomations?: () => void;
  /** Absent while the Bots feature flag is off, which hides the button. */
  onBots?: () => void;
  /** What the bots' conversations need, for the button's dot. */
  botsNeed?: ReturnType<typeof sideNeed>;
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

  const inboxDot =
    inbox.waiting > 0
      ? NEED_DOT.waiting
      : inbox.unread > 0
        ? NEED_DOT.unread
        : null;

  return (
    // Transparent so the window shows through; the shorthand also clears the paper layers the mailchimp theme gives [data-chrome].
    <nav
      data-chrome="rail"
      aria-label="Sections"
      className="flex w-14 shrink-0 flex-col items-center pt-1.5 pb-3 [background:transparent]"
    >
      <span className="mb-2 flex h-9 items-center justify-center select-none">
        {share ? <ShareLogo size={18} /> : <Logo size={15} />}
      </span>
      <div className="flex flex-col items-center gap-1">
        <RailButton label="Home" active={view.kind === 'home'} onClick={onHome}>
          <HouseIcon size={17} />
        </RailButton>
        <RailButton
          label={
            inbox.waiting
              ? `Inbox · ${inbox.waiting} waiting`
              : inbox.unread
                ? `Inbox · ${inbox.unread} unread`
                : 'Inbox'
          }
          active={view.kind === 'inbox'}
          onClick={onInbox}
          dot={inboxDot}
        >
          <InboxIcon size={17} />
        </RailButton>
        {onBots && (
          <RailButton
            label={botsNeed ? `Bots · ${botsNeed.text}` : 'Bots'}
            active={view.kind === 'bots'}
            onClick={onBots}
            dot={botsNeed?.dot ?? null}
          >
            <BotIcon size={17} />
          </RailButton>
        )}
        <RailButton label="Find" shortcut="⌘K" active={false} onClick={onFind}>
          <SearchIcon size={17} />
        </RailButton>
      </div>
      <span aria-hidden className="my-2.5 h-px w-5.5 shrink-0 bg-hairline" />
      {/* Projects scroll on their own when there are more than fit, so the foot stays put. */}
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
                {/* The open project gets a short bar at the rail's edge, so it reads as the column's subject. */}
                {active && (
                  <span
                    aria-hidden
                    className="absolute top-2 bottom-2 -left-2.5 w-[3px] rounded-r-[3px] bg-ink/70"
                  />
                )}
                <RailButton
                  label={need ? `${p.name} · ${need.text}` : p.name}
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
      <div className="flex flex-col items-center gap-1 pt-2">
        {onAutomations && (
          <RailButton
            label="Automations"
            active={view.kind === 'automations'}
            onClick={onAutomations}
          >
            <CalendarClockIcon size={17} />
          </RailButton>
        )}
        <RailButton
          label="Memory"
          active={view.kind === 'memory'}
          onClick={onMemory}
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

/**
 * A rail item: its icon on a tile that lifts off the floor when it's the current one, its name in a tooltip to the
 * right, and an optional dot in its corner for what needs you there.
 */
function RailButton({
  active,
  label,
  shortcut,
  dot,
  children,
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'children'> & {
  active: boolean;
  label: string;
  shortcut?: string;
  /** One of NEED_DOT's classes, drawn in the top right corner. */
  dot?: string | null;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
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
      <TooltipContent side="right" sideOffset={8}>
        {label}
        {shortcut && <span className="opacity-60">{shortcut}</span>}
      </TooltipContent>
    </Tooltip>
  );
}
