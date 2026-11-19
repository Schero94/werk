import {
  FilesIcon,
  GitBranchIcon,
  HistoryIcon,
  ListChecksIcon,
  type LucideIcon,
  PlugIcon,
} from 'lucide-react';
import {type ReactNode, useState} from 'react';

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@/components/ui/dropdown-menu';
import {Tabs, TabsList, TabsTrigger} from '@/components/ui/tabs';
import {SidebarResizeHandle, useSidebarWidth} from '@/features/sidebar';
import {cn} from '@/lib/utils';

import {type PanelShortcut, panelShortcutLabel} from './panel-shortcut';

export const PANEL_TABS = [
  'files',
  'agents',
  'changes',
  'checks',
  'ports',
] as const;
export type PanelTab = (typeof PANEL_TABS)[number];

/** Where the panel's tabs sit: in the window bar above it, or in a strip down its right edge. */
export const BAR_POSITIONS = ['top', 'side'] as const;
export type BarPosition = (typeof BAR_POSITIONS)[number];

/** A tab's badge: a count (changed files), or how its checks stand, as a dot. */
export type PanelBadge =
  | number
  | 'success'
  | 'failure'
  | 'pending'
  | 'cancelled';

const TAB_INFO: Record<
  PanelTab,
  {title: string; icon: LucideIcon; shortcut?: PanelShortcut}
> = {
  files: {title: 'Explorer', icon: FilesIcon, shortcut: 'files'},
  agents: {title: 'Agents', icon: HistoryIcon},
  changes: {title: 'Source Control', icon: GitBranchIcon, shortcut: 'changes'},
  checks: {title: 'Checks', icon: ListChecksIcon},
  ports: {title: 'Ports', icon: PlugIcon, shortcut: 'ports'},
};

const DOT: Record<Exclude<PanelBadge, number>, string> = {
  success: 'bg-success-ink',
  failure: 'bg-error-ink',
  pending: 'bg-warning-ink',
  cancelled: 'bg-muted-ink',
};

const MAC = navigator.platform.startsWith('Mac');

const tabLabel = (tab: PanelTab) => {
  const {title, shortcut} = TAB_INFO[tab];
  const keys = shortcut && panelShortcutLabel(shortcut, MAC);

  return keys ? `${title} (${keys})` : title;
};

const MIN_WIDTH = 280;
const MAX_WIDTH = 640;

/** The panel's width, kept across launches. The app holds it so the window bar can line the panel's tabs up above it. */
export const usePanelWidth = () =>
  useSidebarWidth({key: 'rokura.panel.width', min: MIN_WIDTH, max: MAX_WIDTH});

/**
 * The panel's tabs as icons: across the window bar above the panel (`top`), or down its right edge (`side`). Right-click
 * them to move them.
 */
export function PanelTabs({
  tab,
  onTab,
  badges,
  position,
  onPosition,
}: {
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  badges: Partial<Record<PanelTab, PanelBadge>>;
  position: BarPosition;
  onPosition: (position: BarPosition) => void;
}) {
  const side = position === 'side';

  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <Tabs
            value={tab}
            onValueChange={v => onTab(v as PanelTab)}
            orientation={side ? 'vertical' : 'horizontal'}
            className={cn(side && 'w-10 shrink-0 justify-center gap-0 pt-2')}
          />
        }
      >
        <TabsList variant="line" className={cn(side && 'gap-1')}>
          {PANEL_TABS.map(id => {
            const Icon = TAB_INFO[id].icon;
            const badge = id === tab ? undefined : badges[id];

            return (
              <TabsTrigger
                key={id}
                value={id}
                aria-label={tabLabel(id)}
                title={tabLabel(id)}
                className={cn(side && 'size-8 justify-center')}
              >
                <Icon size={15} />
                {typeof badge === 'number' && badge > 0 && (
                  <span
                    aria-hidden
                    className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-ink px-1 text-[9px] leading-none font-semibold text-canvas tabular-nums"
                  >
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
                {typeof badge === 'string' && (
                  <span
                    aria-hidden
                    className={cn(
                      'absolute top-0.5 right-0.5 size-1.5 rounded-full',
                      DOT[badge],
                    )}
                  />
                )}
              </TabsTrigger>
            );
          })}
        </TabsList>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <DropdownMenuGroup>
          <DropdownMenuLabel>Tabs</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={position}
            onValueChange={v => onPosition(v as BarPosition)}
          >
            <DropdownMenuRadioItem value="top">
              At the top
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="side">
              On the side
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The open tab's name, for the window bar when the tabs are on the side. */
export function PanelTitle({tab}: {tab: PanelTab}) {
  return (
    <span className="truncate px-2 type-caption font-semibold tracking-wider text-muted-ink uppercase">
      {TAB_INFO[tab].title}
    </span>
  );
}

/**
 * The panel on the page's right, as in an editor: the project's files, past agent sessions, source control, the
 * branch's pull request checks and the ports its servers listen on. Its tabs are in the window bar above it, or down
 * its right edge (`tabs`). A tab is drawn once first opened and then kept, so switching back keeps its state (a tree's
 * open folders). Its left edge drags to resize it.
 */
export function RightPanel({
  tab,
  size,
  tabs,
  panels,
}: {
  tab: PanelTab;
  size: ReturnType<typeof usePanelWidth>;
  /** The tab strip, when the tabs are on the side. */
  tabs?: ReactNode;
  panels: Record<PanelTab, ReactNode>;
}) {
  const [opened, setOpened] = useState<ReadonlySet<PanelTab>>(
    () => new Set([tab]),
  );

  if (!opened.has(tab)) setOpened(new Set([...opened, tab]));

  return (
    <aside
      style={{width: size.width}}
      className="relative flex shrink-0 border-l border-hairline-soft [background:var(--color-canvas)]"
    >
      <SidebarResizeHandle
        edge="left"
        label="Resize right panel"
        min={MIN_WIDTH}
        max={MAX_WIDTH}
        width={size.width}
        onWidth={size.setWidth}
        onResizing={size.setResizing}
      />
      <div className="flex min-w-0 flex-1 flex-col pt-3">
        {PANEL_TABS.filter(id => opened.has(id)).map(id => (
          <div
            key={id}
            className={cn(
              'flex min-h-0 flex-1 flex-col',
              id !== tab && 'hidden',
            )}
          >
            {panels[id]}
          </div>
        ))}
      </div>
      {tabs && (
        <div className="flex shrink-0 border-l border-hairline-soft">
          {tabs}
        </div>
      )}
    </aside>
  );
}
