import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';

import {Toaster} from '@/components/ui/sonner';
import {TooltipProvider} from '@/components/ui/tooltip';
import {host, local} from '@/lib/host';
import {showScrollbarsWhileScrolling} from '@/lib/scrollbars';
import {applyTheme} from '@/lib/theme';

import {App} from './app/app';

import './styles/index.css';

document.body.dataset.platform = host.platform;
// macOS hides the traffic lights in full screen, so the bar drops the space it keeps for them.
local()?.onFullscreenChanged(on => {
  document.body.toggleAttribute('data-fullscreen', on);
});

// Escape pressed in a PDF's frame, which keeps its keys: replay it on the frame's element, so whatever shows the PDF
// (a dialog, a file tab) handles it as if the key had reached the app.
local()?.onFrameEscape(() => {
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    }),
  );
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
