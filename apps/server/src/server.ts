import type {Server} from 'node:http';

import {type AppHandlers, createHost, type Host} from '@n8n-loop/host';
import type {CloudProvider} from '@n8n-loop/sandbox';

import {DeviceStore} from './devices';
import {type ServerConfig, serverEnv} from './env';
import {createHttpServer} from './http';

/**
 * Calls only a desktop app serves (terminals, tabs, its dev-data switch). The dispatcher already refuses them for
 * remote clients; these answer anything that slips past the same way.
 */
const noAppHandlers = new Proxy({} as AppHandlers, {
  get: (_, name) => () => {
    throw new Error(
      `${String(name)} only works in the desktop app on the computer running the host.`,
    );
  },
});

export interface CloudServer {
  host: Host;
  devices: DeviceStore;
  http: Server;
  close(): Promise<void>;
}

/** A cloud host: `createHost` on a cloud-only env, served over HTTP to paired devices. Not listening yet. */
export function createCloudServer(
  config: Pick<ServerConfig, 'dataDir' | 'secretKey' | 'webDir'>,
  options: {cloudProvider?: CloudProvider; loadCatalog?: boolean} = {},
): CloudServer {
  const host = createHost({
    env: serverEnv(config, options.cloudProvider),
    loadCatalog: options.loadCatalog,
  });

  const devices = new DeviceStore(config.dataDir);
  const http = createHttpServer({
    dispatcher: host.dispatcher(() => noAppHandlers),
    events: host.events,
    devices,
    webDir: config.webDir,
  });

  return {
    host,
    devices,
    http,
    async close() {
      http.closeAllConnections();
      await new Promise<void>(resolve => http.close(() => resolve()));
      await host.dispose();
    },
  };
}
