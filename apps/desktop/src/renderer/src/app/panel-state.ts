import {useSidebarWidth} from '@/features/sidebar';

export const PANEL_TABS = [
  'files',
  'agents',
  'changes',
  'checks',
  'ports',
] as const;
export type PanelTab = (typeof PANEL_TABS)[number];

/** The right panel's tabs in a bot's conversation. */
export const BOT_PANEL_TABS = ['requests', 'folders'] as const;
export type BotPanelTab = (typeof BOT_PANEL_TABS)[number];

/** Where the panel's tabs sit: in the window bar above it, or in a strip down its right edge. */
export const BAR_POSITIONS = ['top', 'side'] as const;
export type BarPosition = (typeof BAR_POSITIONS)[number];

/** The panel's width, kept across launches, with the same limits as the left sidebar. The app holds it so the window bar can line the panel's tabs up above it. */
export const usePanelWidth = () => useSidebarWidth({key: 'rokura.panel.width'});
