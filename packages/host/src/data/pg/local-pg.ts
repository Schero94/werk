import {createHash} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

import EmbeddedPostgresImport from 'embedded-postgres';

import {migratePgliteCluster, needsPgliteMigration} from './migrate-pglite';
import {ServerSql} from './server-sql';
import type {Sql, SqlValue} from './sql';

// Handle both ESM default export and CJS `{__esModule: true, default}` interop when bundled into Electron main/server.
const EmbeddedPostgres = (
  typeof EmbeddedPostgresImport === 'function'
    ? EmbeddedPostgresImport
    : (
        EmbeddedPostgresImport as unknown as {
          default: typeof EmbeddedPostgresImport;
        }
      ).default
) as typeof EmbeddedPostgresImport;

/**
 * Env var pointing at an already-running local Postgres cluster (e.g. started by `apps/desktop/scripts/dev.mjs` so
 * `electron-vite --watch` restarts reuse a warm cluster). When set, `openLocalPostgres()` connects to it directly
 * with one schema per `dir` instead of spawning its own cluster.
 */
export const LOCAL_PG_URL_ENV = 'N8N_LOOP_LOCAL_PG_URL';

const PG_USER = 'postgres';
const PG_PASSWORD = 'loop-local-pg';

/** Stable Postgres schema name for a directory, so profiles stay isolated on a shared local Postgres cluster. */
export function localPgSchema(dir: string): string {
  const hash = createHash('sha256')
    .update(resolve(dir))
    .digest('hex')
    .slice(0, 16);

  return `loop_${hash}`;
}

/** Finds an unused TCP port on localhost. */
export function findFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();

      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Could not determine free port.')));

        return;
      }

      const {port} = addr;
      server.close(err => (err ? reject(err) : resolvePort(port)));
    });
  });
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;

  try {
    process.kill(pid, 0);

    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Removes a stale `postmaster.pid` left behind by a killed/crashed Postgres process (or an APFS clone of a running
 * data folder) when its recorded PID is no longer alive.
 */
function clearStalePid(pgDir: string): void {
  const pidFile = join(pgDir, 'postmaster.pid');
  if (!existsSync(pidFile)) return;

  try {
    const firstLine = readFileSync(pidFile, 'utf8')
      .split(/\r?\n/, 1)[0]
      ?.trim();

    const pid = Number(firstLine);
    if (!isProcessAlive(pid)) unlinkSync(pidFile);
  } catch {
    // Let Postgres report any genuine lock problem itself.
  }
}

/**
 * Starts (initialising if needed) an embedded native Postgres cluster in `pgDir` on a free localhost port.
 * Returns the connection URL and a `stop()` function that shuts the cluster down cleanly.
 */
export async function startEmbeddedPostgres(options: {
  databaseDir: string;
  persistent?: boolean;
  onLog?: (line: string) => void;
  onError?: (err: unknown) => void;
}): Promise<{url: string; port: number; stop: () => Promise<void>}> {
  const {databaseDir, persistent = true} = options;
  mkdirSync(databaseDir, {recursive: true, mode: 0o700});
  clearStalePid(databaseDir);

  const port = await findFreePort();
  const pg = new EmbeddedPostgres({
    databaseDir,
    port,
    user: PG_USER,
    password: PG_PASSWORD,
    authMethod: 'password',
    persistent,
    // Keep Postgres strictly on loopback and avoid noisy stdout during normal operation.
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1'],
    onLog: options.onLog ?? (() => {}),
    onError: options.onError ?? (err => console.error('[pg]', err)),
  });

  if (!existsSync(join(databaseDir, 'PG_VERSION'))) {
    await pg.initialise();
  }

  await pg.start();

  const url = `postgres://${PG_USER}:${PG_PASSWORD}@127.0.0.1:${port}/postgres`;
  let stopped = false;

  return {
    url,
    port,
    stop: async () => {
      if (stopped) return;
      stopped = true;
      await pg.stop();
    },
  };
}

class EmbeddedPostgresSql implements Sql {
  private closed = false;

  constructor(
    private readonly inner: ServerSql,
    private readonly cleanup: () => Promise<void>,
  ) {}

  query<T = Record<string, unknown>>(
    text: string,
    params: readonly SqlValue[] = [],
  ): Promise<T[]> {
    return this.inner.query<T>(text, params);
  }

  exec(text: string): Promise<void> {
    return this.inner.exec(text);
  }

  transaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T> {
    return this.inner.transaction(fn);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    try {
      await this.inner.close();
    } finally {
      await this.cleanup();
    }
  }
}

/**
 * Opens a local native Postgres database:
 * - When `N8N_LOOP_LOCAL_PG_URL` is set and `dir` does NOT already contain its own on-disk Postgres cluster
 *   (`PG_VERSION`), connects to that warm shared cluster using a schema isolated to `dir` (used in `pnpm desktop`
 *   dev mode so watch restarts don't cold-start Postgres).
 * - If `dir` already contains its own `PG_VERSION` (e.g. a pre-seeded database folder, a cloned profile, or a
 *   migrated user data folder), always starts embedded Postgres directly on `dir` so its on-disk data is preserved.
 * - Otherwise starts an embedded native Postgres cluster: persisted in `dir` when provided, or in an ephemeral temp
 *   folder (removed on `close()`) when `dir` is omitted (e.g. unit tests).
 */
export async function openLocalPostgres(dir?: string): Promise<Sql> {
  const sharedUrl = process.env[LOCAL_PG_URL_ENV]?.trim();
  const hasOwnCluster = Boolean(dir && existsSync(join(dir, 'PG_VERSION')));

  if (sharedUrl && !hasOwnCluster) {
    const schema = dir
      ? localPgSchema(dir)
      : `loop_ephemeral_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    return new ServerSql(sharedUrl, schema, undefined, {createSchema: true});
  }

  const persistent = Boolean(dir);
  const databaseDir = dir ?? mkdtempSync(join(tmpdir(), 'n8n-loop-pg-'));

  if (persistent && needsPgliteMigration(databaseDir)) {
    await migratePgliteCluster(databaseDir, stagingDir =>
      startEmbeddedPostgres({databaseDir: stagingDir, persistent: true}),
    );
  }

  const cluster = await startEmbeddedPostgres({databaseDir, persistent});

  try {
    const inner = new ServerSql(cluster.url);

    return new EmbeddedPostgresSql(inner, async () => {
      await cluster.stop();
      if (!persistent) rmSync(databaseDir, {recursive: true, force: true});
    });
  } catch (err) {
    await cluster.stop().catch(() => {});
    if (!persistent) rmSync(databaseDir, {recursive: true, force: true});
    throw err;
  }
}
