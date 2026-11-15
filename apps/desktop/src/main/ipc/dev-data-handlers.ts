import type {Handlers} from '@n8n-loop/host';
import {app, nativeTheme, shell} from 'electron';

import {DevData} from '../dev-data';

type DevHandlers = Pick<
  Handlers,
  'devData' | 'devDataUse' | 'devDataDelete' | 'devDataReveal' | 'devAppearance'
>;

function devOnly(): never {
  throw new Error('Only available in the dev build.');
}

/** `restart` tears the app's state down and builds it again on the folder `userData` now points at. */
export function devDataHandlers(
  dev: DevData,
  restart: () => Promise<void>,
): DevHandlers {
  if (!DevData.enabled) {
    return {
      devData: devOnly,
      devDataUse: devOnly,
      devDataDelete: devOnly,
      devDataReveal: devOnly,
      devAppearance: devOnly,
    };
  }

  return {
    devData: () => dev.state(),
    async devDataUse(id) {
      if (id === 'fresh') dev.createFresh();
      else dev.select(id);
      await restart();
    },
    async devDataDelete(id) {
      // The database in use is open: move back to the shared one, and delete it once the stores let go.
      if (id === dev.active) {
        dev.select(null);
        await restart();
      }

      dev.remove(id);

      return dev.state();
    },
    devDataReveal() {
      void shell.openPath(app.getPath('userData'));
    },
    devAppearance(mode) {
      nativeTheme.themeSource = mode;
    },
  };
}
