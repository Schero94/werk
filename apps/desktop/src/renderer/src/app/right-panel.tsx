import {FilesIcon, FolderIcon, GitBranchIcon, SendIcon} from 'lucide-react';
import type {ReactNode} from 'react';

import {Tabs, TabsList, TabsTrigger} from '@/components/ui/tabs';
import {SidebarResizeHandle} from '@/features/sidebar';
import {cn} from '@/lib/utils';

import type {BotPanelTab, PanelTab, usePanelWidth} from './panel-state';

/** The panel's tabs as icons, for the window bar above the panel. */
export function PanelTabs({
  tab,
  onTab,
}: {
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
}) {
  return (
    <Tabs value={tab} onValueChange={v => onTab(v as PanelTab)}>
      <TabsList variant="line">
        <TabsTrigger value="files" aria-label="Files" title="Files">
          <FilesIcon size={15} />
        </TabsTrigger>
        <TabsTrigger value="changes" aria-label="Changes" title="Changes">
          <GitBranchIcon size={15} />
        </TabsTrigger>
      </TabsList>
    </Tabs>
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
        <TabsTrigger value="requests" aria-label="Requests" title="Requests">
          <SendIcon size={15} />
        </TabsTrigger>
        <TabsTrigger value="folders" aria-label="Folders" title="Folders">
          <FolderIcon size={15} />
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

/**
 * The panel on the page's right: the project's files, and the files the thread changed. Its tabs are in the window bar above it. The tabs stay mounted, so switching keeps the tree's open folders.
 * Its left edge drags to resize it.
 */
export function RightPanel({
  tab,
  size,
  files,
  changes,
}: {
  tab: PanelTab;
  size: ReturnType<typeof usePanelWidth>;
  files: ReactNode;
  changes: ReactNode;
}) {
  return (
    <PanelAside size={size}>
      <div
        className={cn(
          'flex min-h-0 flex-1 flex-col',
          tab !== 'files' && 'hidden',
        )}
      >
        {files}
      </div>
      <div
        className={cn(
          'flex min-h-0 flex-1 flex-col',
          tab !== 'changes' && 'hidden',
        )}
      >
        {changes}
      </div>
    </PanelAside>
  );
}

/** The right panel's frame, its left edge dragging to resize it: the files and changes, or a bot's requests. */
export function PanelAside({
  size,
  children,
}: {
  size: ReturnType<typeof usePanelWidth>;
  children: ReactNode;
}) {
  return (
    <aside
      style={{width: size.width}}
      className="relative flex shrink-0 flex-col border-l border-hairline-soft pt-3 [background:var(--color-canvas)]"
    >
      <SidebarResizeHandle
        edge="left"
        label="Resize right panel"
        width={size.width}
        onWidth={size.setWidth}
        onResizing={size.setResizing}
      />
      {children}
    </aside>
  );
}
