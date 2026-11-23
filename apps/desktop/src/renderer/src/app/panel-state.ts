import {useSidebarWidth} from '@/features/sidebar';

export const PANEL_TABS = ['files', 'changes'] as const;
export type PanelTab = (typeof PANEL_TABS)[number];

/** The right panel's tabs in a bot's conversation. */
export const BOT_PANEL_TABS = ['requests', 'folders'] as const;
export type BotPanelTab = (typeof BOT_PANEL_TABS)[number];

/** The panel's width, kept across launches, with the same limits as the left sidebar. The app holds it so the window bar can line the panel's tabs up above it. */
export const usePanelWidth = () => useSidebarWidth({key: 'rokura.panel.width'});
