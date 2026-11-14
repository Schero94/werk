import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';

import {Toaster} from '@/components/ui/sonner';
import {TooltipProvider} from '@/components/ui/tooltip';
import {host, local} from '@/lib/host';
import {showNotice} from '@/lib/notify';
import {showScrollbarsWhileScrolling} from '@/lib/scrollbars';
import {applyTheme} from '@/lib/theme';

import {App} from './app/app';

import './styles/index.css';

document.body.dataset.platform = host.platform;
// macOS hides the traffic lights in full screen, so the bar drops the space it keeps for them.
local()?.onFullscreenChanged(on => {
  document.body.toggleAttribute('data-fullscreen', on);
});

// A downloaded update offers a restart in a notice that stays until dismissed, once per version, so the 30-minute
// checks don't bring a dismissed one back. Ignored, it installs on the next quit.
let offered: string | undefined;
local()?.onUpdateChanged(s => {
  if (s.status !== 'ready' || s.next === offered) return;
  offered = s.next;
  showNotice({
    id: 'update-ready',
    sticky: true,
    tone: 'info',
    title: `n8n Loop ${s.next} is ready`,
    lines: ['Restart to update, or it installs next time you quit.'],
    actions: [
      {
        label: 'Restart',
        primary: true,
        onClick: () => void local()?.updateInstall(),
      },
    ],
  });
});

applyTheme();
showScrollbarsWhileScrolling();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider>
      <App />
      <Toaster />
    </TooltipProvider>
  </StrictMode>,
);
