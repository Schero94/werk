import type {Project} from '@n8n-loop/protocol/host-api/types';
import {
  BotIcon,
  CalendarClockIcon,
  ChartColumnIcon,
  CloudIcon,
  FolderPlusIcon,
  GitBranchIcon,
  GitForkIcon,
  InboxIcon,
} from 'lucide-react';
import type {ComponentProps, ReactNode} from 'react';

import {BrainIcon, SettingsIcon} from '@/components/icons';
import {
  PROJECT_TABS,
  ProjectGlyph,
  type ProjectTabId,
  sourceDetail,
} from '@/features/projects';
import {SETTINGS_TABS, type SettingsTabId} from '@/features/settings';
import {cn} from '@/lib/utils';

import {DevDataMenu} from './dev-data-menu';

/** The places the hub breadcrumb can start from. */
const HUB_SECTIONS = {
  inbox: {label: 'Inbox', icon: InboxIcon},
  automations: {label: 'Automations', icon: CalendarClockIcon},
  bots: {label: 'Bots', icon: BotIcon},
} as const;

type HubSection = keyof typeof HUB_SECTIONS;

/** Where you are. Sits in the window's top bar, after its navigation buttons. */
export function Titlebar({
  settingsTab,
  settingsPage,
  onSettingsTab,
  projectTab,
  projectSettings,
  creatingProject = false,
  project,
  place,
  tabs,
  showingUsage = false,
  memory,
  hub,
  automation,
  onNewThread,
}: {
  /** The Inbox or an Automations page is open: its section, the page under it, and the way back to the section. */
  hub?: {
    section: HubSection;
    page?: string;
    onSection: () => void;
  } | null;
  /**
   * The open thread is an automation's run, or a bot's conversation: the breadcrumb leads back through that section and
   * the automation or bot instead of the project.
   */
  automation?: {
    /** Automations unless said. */
    section?: 'automations' | 'bots';
    name: string;
    onOpen: () => void;
    onAutomations: () => void;
  } | null;
  /** The settings tab being shown, or null outside settings. */
  settingsTab: SettingsTabId | null;
  /** A page under the settings tab, such as a provider; the tab's crumb then leads back to it. */
  settingsPage?: string;
  onSettingsTab?: (tab: SettingsTabId) => void;
  /** The project section being shown, or null outside project editing. */
  projectTab: ProjectTabId | null;
  /** The project being edited, if any. */
  projectSettings: Project | undefined;
  /** The new-project form is open; the breadcrumb names it instead of the thread. */
  creatingProject?: boolean;
  project: Project | undefined;
  /**
   * Where the thread works, for a git project: Local's branch, a worktree, or Cloud. Shown after the project name in
   * the same step, which then starts a new thread there. Absent for a project without git, so its path says nothing
   * about branches.
   */
  place?: {
    kind: 'branch' | 'worktree' | 'cloud';
    label: string;
    onNewThread: () => void;
  } | null;
  /** The thread's tabs, which end the breadcrumb after the project name. */
  tabs: ReactNode;
  /** The usage page is open; the breadcrumb names it instead of the thread. */
  showingUsage?: boolean;
  /** The Memory page is open, at this section; the breadcrumb names it. */
  memory?: string | null;
  /** The breadcrumb's project name opens a new thread in it. */
  onNewThread: () => void;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-0.5">
      {memory ? (
        <Breadcrumb>
          <span className={BREADCRUMB_ITEM}>
            <BrainIcon size={14} />
            <BreadcrumbText>Memory</BreadcrumbText>
          </span>
          <BreadcrumbSeparator />
          <BreadcrumbCurrent>{memory}</BreadcrumbCurrent>
        </Breadcrumb>
      ) : hub ? (
        <Breadcrumb>
          {hub.page ? (
            <>
              <button
                type="button"
                className={cn(BREADCRUMB_ITEM, BREADCRUMB_LINK)}
                onClick={hub.onSection}
              >
                <HubSectionIcon section={hub.section} />
                <BreadcrumbText className="text-inherit">
                  {HUB_SECTIONS[hub.section].label}
                </BreadcrumbText>
              </button>
              <BreadcrumbSeparator />
              <BreadcrumbCurrent>{hub.page}</BreadcrumbCurrent>
            </>
          ) : (
            <span className={BREADCRUMB_ITEM}>
              <HubSectionIcon section={hub.section} />
              <BreadcrumbText className="text-ink">
                {HUB_SECTIONS[hub.section].label}
              </BreadcrumbText>
            </span>
          )}
        </Breadcrumb>
      ) : showingUsage ? (
        <Breadcrumb>
          <span className={BREADCRUMB_ITEM}>
            <ChartColumnIcon size={14} />
            <BreadcrumbText className="text-ink">Usage</BreadcrumbText>
          </span>
        </Breadcrumb>
      ) : settingsTab ? (
        <Breadcrumb>
          <span className={BREADCRUMB_ITEM}>
            <SettingsIcon size={14} />
            <BreadcrumbText>Settings</BreadcrumbText>
          </span>
          <BreadcrumbSeparator />
          {settingsPage ? (
            <>
              <button
                type="button"
                className={cn(BREADCRUMB_ITEM, BREADCRUMB_LINK)}
                onClick={() => onSettingsTab?.(settingsTab)}
              >
                <BreadcrumbText className="text-inherit">
                  {SETTINGS_TABS.find(t => t.id === settingsTab)?.label}
                </BreadcrumbText>
              </button>
              <BreadcrumbSeparator />
              <BreadcrumbCurrent>{settingsPage}</BreadcrumbCurrent>
            </>
          ) : (
            <BreadcrumbCurrent>
              {SETTINGS_TABS.find(t => t.id === settingsTab)?.label}
            </BreadcrumbCurrent>
          )}
        </Breadcrumb>
      ) : projectTab ? (
        <Breadcrumb>
          <span className={BREADCRUMB_ITEM}>
            <ProjectGlyph icon={projectSettings?.icon} size={14} />
            <BreadcrumbText>{projectSettings?.name}</BreadcrumbText>
          </span>
          <BreadcrumbSeparator />
          <BreadcrumbCurrent>
            {PROJECT_TABS.find(t => t.id === projectTab)?.label}
          </BreadcrumbCurrent>
        </Breadcrumb>
      ) : creatingProject ? (
        <Breadcrumb>
          <span className={BREADCRUMB_ITEM}>
            <FolderPlusIcon size={14} />
            <BreadcrumbText className="text-ink">New project</BreadcrumbText>
          </span>
        </Breadcrumb>
      ) : automation ? (
        <Breadcrumb>
          <button
            type="button"
            className={cn(BREADCRUMB_ITEM, BREADCRUMB_LINK)}
            onClick={automation.onAutomations}
          >
            <HubSectionIcon section={automation.section ?? 'automations'} />
            <BreadcrumbText className="text-inherit">
              {HUB_SECTIONS[automation.section ?? 'automations'].label}
            </BreadcrumbText>
          </button>
          <BreadcrumbSeparator />
          {/* A bot's conversation is titled with its name already, so the tabs say it once. */}
          {automation.section !== 'bots' && (
            <>
              <button
                type="button"
                className={cn(BREADCRUMB_ITEM, BREADCRUMB_LINK)}
                onClick={automation.onOpen}
              >
                <BreadcrumbText className="text-inherit">
                  {automation.name}
                </BreadcrumbText>
              </button>
              <BreadcrumbSeparator />
            </>
          )}
          {tabs}
        </Breadcrumb>
      ) : (
        project && (
          <Breadcrumb>
            {/* The project and where it works are one step: both start a new thread in the same place. */}
            <button
              type="button"
              className={cn(
                BREADCRUMB_ITEM,
                BREADCRUMB_LINK,
                'group/place',
                place && 'max-w-[320px]',
              )}
              onClick={place ? place.onNewThread : onNewThread}
              title={
                place
                  ? `New thread in ${project.name} on ${place.label}`
                  : project.sources.map(s => sourceDetail(s)).join('\n')
              }
            >
              <ProjectGlyph icon={project.icon} size={14} />
              {/* Muted like the inactive tabs beside it, darkening on hover with them. */}
              <BreadcrumbText className="text-inherit">
                {project.name}
              </BreadcrumbText>
              {place && (
                // Quieter than the name: it says where, not what.
                <span className="ml-1 inline-flex min-w-0 items-center gap-1 text-muted-soft transition-colors duration-(--duration-fast) group-hover/place:text-muted-ink">
                  {place.kind === 'cloud' ? (
                    <CloudIcon size={14} />
                  ) : place.kind === 'worktree' ? (
                    <GitForkIcon size={14} />
                  ) : (
                    <GitBranchIcon size={14} />
                  )}
                  <BreadcrumbText className="max-w-[180px] text-inherit">
                    {place.label}
                  </BreadcrumbText>
                </span>
              )}
            </button>
            <BreadcrumbSeparator />
            {tabs}
          </Breadcrumb>
        )
      )}
      <div className="flex-1" />
      {import.meta.env.DEV && <DevDataMenu />}
    </div>
  );
}

function HubSectionIcon({section}: {section: HubSection}) {
  const Icon = HUB_SECTIONS[section].icon;

  return <Icon size={14} />;
}

function Breadcrumb({className, ...props}: ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-0.5 type-small font-medium [&_svg]:shrink-0',
        className,
      )}
      {...props}
    />
  );
}

const BREADCRUMB_ITEM =
  'inline-flex h-7 max-w-[240px] min-w-0 items-center gap-1.5 rounded-(--radius-sm) px-2 text-muted-ink';

const BREADCRUMB_LINK =
  'cursor-pointer transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover hover:text-ink [-webkit-app-region:no-drag]';

function BreadcrumbText({className, ...props}: ComponentProps<'span'>) {
  return (
    <span className={cn('truncate text-body-strong', className)} {...props} />
  );
}

/** The page you're on: plain ink text, the last step of the path. */
function BreadcrumbCurrent({
  className,
  children,
  ...props
}: ComponentProps<'span'>) {
  return (
    <span className={cn(BREADCRUMB_ITEM, 'text-ink', className)} {...props}>
      <BreadcrumbText className="text-inherit">{children}</BreadcrumbText>
    </span>
  );
}

function BreadcrumbSeparator() {
  return (
    <span aria-hidden className="mx-0.5 shrink-0 text-muted-soft select-none">
      /
    </span>
  );
}
