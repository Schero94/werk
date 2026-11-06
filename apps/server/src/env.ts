import {homedir} from 'node:os';
import {resolve} from 'node:path';

import {type HostEnv, KeyCipher, passthroughImages} from '@rokura/host';
import type {CloudProvider, SandboxFactory} from '@rokura/sandbox';

/** How the server is started, read from the environment by `readConfig`. */
export interface ServerConfig {
  /** Where settings, the workspace and threads live. */
  dataDir: string;
  /** 32 bytes, base64: encrypts API keys and tokens saved in settings. */
  secretKey: string;
  host: string;
  port: number;
  /** Serves the web client from here when set. */
  webDir?: string;
}

/** The config from `ROKURA_*` variables, or an error naming the first one missing. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const secretKey = env.ROKURA_SECRET_KEY;
  if (!secretKey)
    throw new Error(
      'Set ROKURA_SECRET_KEY to 32 random bytes, base64-encoded (e.g. `openssl rand -base64 32`).',
    );

  return {
    dataDir: resolve(env.ROKURA_DATA_DIR ?? `${homedir()}/.rokura-server`),
    secretKey,
    // Tailscale or the LAN only for now: bind to localhost unless told otherwise.
    host: env.ROKURA_HOST ?? '127.0.0.1',
    port: Number(env.ROKURA_PORT ?? 4317),
    webDir: env.ROKURA_WEB_DIR ? resolve(env.ROKURA_WEB_DIR) : undefined,
  };
}

/** A cloud host has nowhere safe to run commands itself: every thread gets a cloud sandbox instead. */
const noLocalSandboxes: SandboxFactory = () => {
  throw new Error(
    'This host runs threads only in cloud sandboxes; set one up in settings.',
  );
};

/** The host's view of this server: no desktop, secrets under the given key, and cloud-only threads. */
export function serverEnv(
  config: Pick<ServerConfig, 'dataDir' | 'secretKey'>,
  cloudProvider?: CloudProvider,
): HostEnv {
  return {
    dataDir: config.dataDir,
    homeDir: config.dataDir,
    cipher: new KeyCipher(config.secretKey),
    images: passthroughImages,
    sandboxes: noLocalSandboxes,
    cloudProvider,
    cloudOnly: true,
  };
}
