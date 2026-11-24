import {useState} from 'react';

/** Bots keep their own choice, so hiding the sidebar there leaves it as it was everywhere else. */
export type SidebarScope = 'main' | 'bots';

const SIDEBAR_KEYS: Record<SidebarScope, string> = {
  main: 'rokura.sidebar',
  bots: 'rokura.sidebar.bots',
};

const readOpen = (scope: SidebarScope) =>
  localStorage.getItem(SIDEBAR_KEYS[scope]) !== 'hidden';

/** Whether the sidebar is shown, per scope, remembered across launches. */
export function useSidebarOpen(): [
  isOpen: (scope: SidebarScope) => boolean,
  toggle: (scope: SidebarScope) => void,
] {
  const [open, setOpen] = useState<Record<SidebarScope, boolean>>(() => ({
    main: readOpen('main'),
    bots: readOpen('bots'),
  }));

  const toggle = (scope: SidebarScope) => {
    const next = !open[scope];
    localStorage.setItem(SIDEBAR_KEYS[scope], next ? 'shown' : 'hidden');
    setOpen(prev => ({...prev, [scope]: next}));
  };

  return [scope => open[scope], toggle];
}
