import {FilesIcon, GitBranchIcon} from 'lucide-react';
import type {ReactNode} from 'react';

import {Tabs, TabsList, TabsTrigger} from '@/components/ui/tabs';
import {SidebarResizeHandle, useSidebarWidth} from '@/features/sidebar';
import {cn} from '@/lib/utils';

export const PANEL_TABS = ['files', 'changes'] as const;
export type PanelTab = (typeof PANEL_TABS)[number];

const MIN_WIDTH = 280;
const MAX_WIDTH = 640;

/** The panel's width, kept across launches. The app holds it so the window bar can line the panel's tabs up above it. */
export const usePanelWidth = () =>
  useSidebarWidth({key: 'rokura.panel.width', min: MIN_WIDTH, max: MAX_WIDTH});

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

/**
 * The panel on the page's right, as in an editor: the project's files, and the files the thread changed. Its tabs are
 * in the window bar above it. Both tabs stay mounted, so switching keeps the tree's open folders. Its left edge drags
 * to resize it.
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
    <aside
      style={{width: size.width}}
      className="relative flex shrink-0 flex-col border-l border-hairline-soft pt-3 [background:var(--color-canvas)]"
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
    </aside>
  );
}
