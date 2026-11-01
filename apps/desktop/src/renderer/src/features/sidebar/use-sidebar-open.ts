import {useState} from 'react';

const SIDEBAR_KEY = 'rokura.sidebar';

/** Whether the sidebar is shown, remembered across launches. */
export function useSidebarOpen(): [open: boolean, toggle: () => void] {
  const [open, setOpen] = useState(
    () => localStorage.getItem(SIDEBAR_KEY) !== 'hidden',
  );

  const toggle = () => {
    localStorage.setItem(SIDEBAR_KEY, open ? 'hidden' : 'shown');
    setOpen(!open);
  };

  return [open, toggle];
}
