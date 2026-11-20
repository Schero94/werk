import {FilesIcon, GitBranchIcon, MessagesSquareIcon} from 'lucide-react';
import type {ReactNode} from 'react';

import {Tabs, TabsList, TabsTrigger} from '@/components/ui/tabs';
import {SidebarResizeHandle, useSidebarWidth} from '@/features/sidebar';
import {cn} from '@/lib/utils';

export const PANEL_TABS = ['threads', 'files', 'changes'] as const;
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
  need,
}: {
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  /** The other threads needing the user: the Threads tab gets a dot and their count, as the title bar's switcher. */
  need?: {needing: readonly unknown[]; tone: {ink: string; dot: string} | null};
}) {
  const count = need?.needing.length ?? 0;
  const tone = count ? need?.tone : null;
  const label = count
    ? `Threads, ${count} other ${count === 1 ? 'needs' : 'need'} you`
    : 'Threads';

  return (
    <Tabs value={tab} onValueChange={v => onTab(v as PanelTab)}>
      <TabsList variant="line">
        <TabsTrigger value="threads" aria-label={label} title={label}>
          {/* As on the title bar's thread switcher: the dot sits in a notch cut from the icon. */}
          <span className="relative flex">
            <MessagesSquareIcon
              size={15}
              className={cn(
                tone &&
                  '[mask-image:radial-gradient(circle_at_calc(100%-1px)_1px,transparent_6px,black_6.5px)]',
              )}
            />
            {tone && (
              <span className={cn('absolute -top-0.5 -right-0.5', tone.dot)} />
            )}
          </span>
          {tone && (
            <span className={cn('type-caption tabular-nums', tone.ink)}>
              {count}
            </span>
          )}
        </TabsTrigger>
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
 * The panel on the page's right: the place's threads, the project's files, and the files the thread changed. Its tabs are in the window bar above it. The tabs stay mounted, so switching keeps the tree's open folders.
 * Its left edge drags to resize it.
 */
export function RightPanel({
  tab,
  size,
  files,
  changes,
  threads,
}: {
  tab: PanelTab;
  size: ReturnType<typeof usePanelWidth>;
  files: ReactNode;
  changes: ReactNode;
  threads: ReactNode;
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
      <div
        className={cn(
          'flex min-h-0 flex-1 flex-col',
          tab !== 'threads' && 'hidden',
        )}
      >
        {threads}
      </div>
    </aside>
  );
}
