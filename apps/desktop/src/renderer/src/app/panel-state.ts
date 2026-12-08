import {useSidebarWidth} from '../features/sidebar/use-sidebar-width';

export const PANEL_TABS = [
  'changes',
  'files',
  'agents',
  'ports',
  'scripts',
] as const;
export type PanelTab = (typeof PANEL_TABS)[number];

const NON_GIT_PANEL_TABS: readonly PanelTab[] = ['files', 'agents', 'scripts'];

/** The right panel's tabs for a workspace: Source Control and Ports only appear when the workspace has git. */
export const visiblePanelTabs = (hasGit: boolean): readonly PanelTab[] =>
  hasGit ? PANEL_TABS : NON_GIT_PANEL_TABS;

/** The active tab to show, falling back to `files` when the stored tab isn't available in this workspace. */
export const resolvePanelTab = (
  tab: PanelTab,
  tabs: readonly PanelTab[],
): PanelTab => (tabs.includes(tab) ? tab : 'files');

/** The right panel's tabs in a bot's conversation. */
export const BOT_PANEL_TABS = ['requests', 'folders'] as const;
export type BotPanelTab = (typeof BOT_PANEL_TABS)[number];

/** Where the panel's tabs sit: across the top of the panel, or in a strip down its right edge. */
export const BAR_POSITIONS = ['top', 'side'] as const;
export type BarPosition = (typeof BAR_POSITIONS)[number];

/** The panel's width, kept across launches, with the same limits as the left sidebar. */
export const usePanelWidth = () => useSidebarWidth({key: 'rokura.panel.width'});
