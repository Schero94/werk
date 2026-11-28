import {
  FilesIcon,
  FolderIcon,
  GitBranchIcon,
  HistoryIcon,
  ListChecksIcon,
  type LucideIcon,
  PlugIcon,
  SendIcon,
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
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {SidebarResizeHandle} from '@/features/sidebar';
import {cn} from '@/lib/utils';

import {type PanelShortcut, panelShortcutLabel} from './panel-shortcut';
import {
  type BarPosition,
  type BotPanelTab,
  PANEL_TABS,
  type PanelTab,
  type usePanelWidth,
} from './panel-state';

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

const tabShortcut = (tab: PanelTab) => {
  const {shortcut} = TAB_INFO[tab];

  return shortcut ? panelShortcutLabel(shortcut, MAC) : undefined;
};

const tabLabel = (tab: PanelTab) => {
  const {title} = TAB_INFO[tab];
  const keys = tabShortcut(tab);

  return keys ? `${title} (${keys})` : title;
};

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
            const {title, icon: Icon} = TAB_INFO[id];
            const shortcut = tabShortcut(id);
            const badge = id === tab ? undefined : badges[id];

            return (
              <Tooltip key={id}>
                <TooltipTrigger
                  render={
                    <TabsTrigger
                      value={id}
                      aria-label={tabLabel(id)}
                      className={cn(side && 'size-8 justify-center')}
                    />
                  }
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
                </TooltipTrigger>
                <TooltipContent side={side ? 'left' : 'bottom'}>
                  <span>{title}</span>
                  {shortcut && (
                    <kbd
                      data-slot="kbd"
                      className="border border-hairline-soft bg-surface-card px-1 py-px font-mono text-[10px] leading-3.5 font-normal text-muted-soft"
                    >
                      {shortcut}
                    </kbd>
                  )}
                </TooltipContent>
              </Tooltip>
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

/** A bot's panel tabs as icons: the requests it handed other bots, and the folders it works in. */
export function BotPanelTabs({
  tab,
  onTab,
}: {
  tab: BotPanelTab;
  onTab: (tab: BotPanelTab) => void;
}) {
  return (
    <Tabs value={tab} onValueChange={v => onTab(v as BotPanelTab)}>
      <TabsList variant="line">
        <Tooltip>
          <TooltipTrigger
            render={<TabsTrigger value="requests" aria-label="Requests" />}
          >
            <SendIcon size={15} />
          </TooltipTrigger>
          <TooltipContent side="bottom">Requests</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={<TabsTrigger value="folders" aria-label="Folders" />}
          >
            <FolderIcon size={15} />
          </TooltipTrigger>
          <TooltipContent side="bottom">Folders</TooltipContent>
        </Tooltip>
      </TabsList>
    </Tabs>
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
    <PanelAside size={size} tabs={tabs}>
      {PANEL_TABS.filter(id => opened.has(id)).map(id => (
        <div
          key={id}
          className={cn('flex min-h-0 flex-1 flex-col', id !== tab && 'hidden')}
        >
          {panels[id]}
        </div>
      ))}
    </PanelAside>
  );
}

/**
 * The right panel's frame, its left edge dragging to resize it: the files and changes, or a bot's requests; with
 * `tabs`, the tab strip down its right edge.
 */
export function PanelAside({
  size,
  tabs,
  children,
}: {
  size: ReturnType<typeof usePanelWidth>;
  tabs?: ReactNode;
  children: ReactNode;
}) {
  return (
    <aside
      style={{width: size.width}}
      className="relative flex shrink-0 border-l border-hairline-soft [background:var(--color-canvas)]"
    >
      <SidebarResizeHandle
        edge="left"
        label="Resize right panel"
        width={size.width}
        onWidth={size.setWidth}
        onResizing={size.setResizing}
      />
      <div className="flex min-w-0 flex-1 flex-col pt-3">{children}</div>
      {tabs && (
        <div className="flex shrink-0 border-l border-hairline-soft">
          {tabs}
        </div>
      )}
    </aside>
  );
}
