import {useSidebarWidth} from '@/features/sidebar';

export const PANEL_TABS = ['threads', 'files', 'changes'] as const;
export type PanelTab = (typeof PANEL_TABS)[number];

/** The panel's width, kept across launches, with the same limits as the left sidebar. The app holds it so the window bar can line the panel's tabs up above it. */
export const usePanelWidth = () => useSidebarWidth({key: 'rokura.panel.width'});
