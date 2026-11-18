import type {Project} from '@n8n-loop/protocol/host-api/types';
import {
  CalendarClockIcon,
  ChartColumnIcon,
  FactoryIcon,
  InboxIcon,
} from 'lucide-react';
import type {ComponentProps, ReactNode} from 'react';

import {CostTag} from '@/components/cost-tag';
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

/** Where you are, and the thread's cost. Sits in the window's top bar, after its navigation buttons. */
export function Titlebar({
  settingsTab,
  settingsPage,
  onSettingsTab,
  projectTab,
  projectSettings,
  project,
  tabs,
  showingUsage = false,
  memory,
  factory,
  hub,
  automation,
  cost,
  onShowCost,
  onNewThread,
}: {
  /** The Inbox or an Automations page is open: its section, the page under it, and the way back to the section. */
  hub?: {
    section: 'inbox' | 'automations';
    page?: string;
    onSection: () => void;
  } | null;
  /** The open thread is an automation's run: the breadcrumb leads back through Automations and that automation instead of the project. */
  automation?: {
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
  project: Project | undefined;
  /** The thread's tabs, which end the breadcrumb after the project name. */
  tabs: ReactNode;
  /** The usage page is open; the breadcrumb names it instead of the thread. */
  showingUsage?: boolean;
  /** The Memory page is open, at this section; the breadcrumb names it. */
  memory?: string | null;
  /** The Factory page is open, for this project; the breadcrumb names both. */
  factory?: Project | null;
  /** What the thread has cost so far in USD; hidden when absent. */
  cost?: number;
  /** Opens the cost breakdown, from the thread cost. */
  onShowCost?: () => void;
  /** The breadcrumb's project name opens a new thread in it. */
  onNewThread: () => void;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-0.5">
      {factory !== undefined && factory !== null ? (
        <Breadcrumb>
          <span className={BREADCRUMB_ITEM}>
            <FactoryIcon size={14} />
            <BreadcrumbText>Factory</BreadcrumbText>
          </span>
          <BreadcrumbSeparator />
          <BreadcrumbCurrent>{factory.name}</BreadcrumbCurrent>
        </Breadcrumb>
      ) : memory ? (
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
                <CalendarClockIcon size={14} />
                <BreadcrumbText className="text-inherit">
                  Automations
                </BreadcrumbText>
              </button>
              <BreadcrumbSeparator />
              <BreadcrumbCurrent>{hub.page}</BreadcrumbCurrent>
            </>
          ) : (
            <span className={BREADCRUMB_ITEM}>
              {hub.section === 'inbox' ? (
                <InboxIcon size={14} />
              ) : (
                <CalendarClockIcon size={14} />
              )}
              <BreadcrumbText className="text-ink">
                {hub.section === 'inbox' ? 'Inbox' : 'Automations'}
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
      ) : automation ? (
        <Breadcrumb>
          <button
            type="button"
            className={cn(BREADCRUMB_ITEM, BREADCRUMB_LINK)}
            onClick={automation.onAutomations}
          >
            <CalendarClockIcon size={14} />
            <BreadcrumbText className="text-inherit">
              Automations
            </BreadcrumbText>
          </button>
          <BreadcrumbSeparator />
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
          {tabs}
        </Breadcrumb>
      ) : (
        project && (
          <Breadcrumb>
            <button
              type="button"
              className={cn(BREADCRUMB_ITEM, BREADCRUMB_LINK)}
              onClick={onNewThread}
              title={project.sources.map(s => sourceDetail(s)).join('\n')}
            >
              <ProjectGlyph icon={project.icon} size={14} />
              {/* Muted like the inactive tabs beside it, darkening on hover with them. */}
              <BreadcrumbText className="text-inherit">
                {project.name}
              </BreadcrumbText>
            </button>
            <BreadcrumbSeparator />
            {tabs}
          </Breadcrumb>
        )
      )}
      <div className="flex-1" />
      {import.meta.env.DEV && <DevDataMenu />}
      {cost !== undefined && (
        <CostTag
          usd={cost}
          className="mr-1.5 type-caption text-muted-soft [-webkit-app-region:no-drag]"
          onClick={onShowCost}
        >
          Thread cost so far
        </CostTag>
      )}
    </div>
  );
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
