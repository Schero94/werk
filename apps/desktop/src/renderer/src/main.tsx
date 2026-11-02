import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';

import {Toaster} from '@/components/ui/sonner';
import {TooltipProvider} from '@/components/ui/tooltip';
import {showScrollbarsWhileScrolling} from '@/lib/scrollbars';
import {applyTheme} from '@/lib/theme';

import {App} from './app/app';

import './styles/index.css';

document.body.dataset.platform = window.rokura.platform;
// macOS hides the traffic lights in full screen, so the bar drops the space it keeps for them.
window.rokura.onFullscreenChanged(on => {
  document.body.toggleAttribute('data-fullscreen', on);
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
