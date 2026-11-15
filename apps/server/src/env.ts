import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

import {type HostEnv, KeyCipher, passthroughImages} from '@n8n-loop/host';
import type {CloudProvider, SandboxFactory} from '@n8n-loop/sandbox';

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

/** The default data folder: `~/.n8n-loop-server`, or the one from when the app was called Rokura if only that exists. */
function defaultDataDir(): string {
  const dir = `${homedir()}/.n8n-loop-server`;
  const legacy = `${homedir()}/.rokura-server`;

  return !existsSync(dir) && existsSync(legacy) ? legacy : dir;
}

/**
 * The config from `N8N_LOOP_*` variables (the older `ROKURA_*` names still work), or an error naming the first one
 * missing.
 */
export function readConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const get = (name: string) =>
    env[`N8N_LOOP_${name}`] || env[`ROKURA_${name}`] || undefined;

  const secretKey = get('SECRET_KEY');
  if (!secretKey)
    throw new Error(
      'Set N8N_LOOP_SECRET_KEY to 32 random bytes, base64-encoded (e.g. `openssl rand -base64 32`).',
    );

  const webDir = get('WEB_DIR');

  return {
    dataDir: resolve(get('DATA_DIR') ?? defaultDataDir()),
    secretKey,
    // Tailscale or the LAN only for now: bind to localhost unless told otherwise.
    host: get('HOST') ?? '127.0.0.1',
    port: Number(get('PORT') ?? 4317),
    webDir: webDir ? resolve(webDir) : undefined,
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
    // The server runs from the repo, so the app's skills are read where they're kept.
    appSkillsDir: resolve(
      dirname(fileURLToPath(import.meta.url)),
      '../../../packages/host/skills',
    ),
  };
}
