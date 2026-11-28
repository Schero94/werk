import {Pool, type PoolClient, types} from 'pg';

import {param, type Sql, type SqlValue} from './sql';

// Match PGlite's text handling for int8 (OID 20): storage code parses timestamps/numbers explicitly.
types.setTypeParser(20, v => v);

/** How long one statement may take before Postgres cancels it. */
const STATEMENT_MS = 60_000;

/**
 * Native async Postgres driver backed by `pg.Pool`.
 *
 * `schema` keeps one account's tables apart from another's in the same database without holding a dedicated worker
 * thread or blocking the Node event loop.
 */
export class ServerSql implements Sql {
  private readonly pool: Pool;
  private readonly schema?: string;
  private schemaReady: Promise<void> | null = null;
  private closed = false;

  constructor(url: string, schema?: string) {
    if (schema && !/^[a-z_][a-z0-9_]{0,62}$/.test(schema))
      throw new Error(`Invalid schema name "${schema}".`);
    this.schema = schema;
    this.pool = new Pool({
      connectionString: url,
      max: 8,
      statement_timeout: STATEMENT_MS,
    });

    // Prevent unhandled pool idle-client errors from crashing the process; the pool replaces broken clients.
    this.pool.on('error', err => {
      console.error('Postgres pool error:', err.message);
    });
  }

  async query<T = Record<string, unknown>>(
    text: string,
    params: readonly SqlValue[] = [],
  ): Promise<T[]> {
    return this.withClient(client => runQuery<T>(client, text, params));
  }

  async exec(text: string): Promise<void> {
    await this.withClient(client => runExec(client, text));
  }

  async transaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T> {
    return this.withClient(async client => {
      await client.query('begin');

      const tx: Sql = {
        query: <R = Record<string, unknown>>(
          text: string,
          params: readonly SqlValue[] = [],
        ) => runQuery<R>(client, text, params),
        exec: (text: string) => runExec(client, text),
        transaction: <R>(inner: (nested: Sql) => Promise<R>) => inner(tx),
        close: () => Promise.resolve(),
      };

      try {
        const result = await fn(tx);
        await client.query('commit');

        return result;
      } catch (err) {
        await client.query('rollback').catch(() => {});
        throw err;
      }
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.pool.end();
  }

  private async ensureSchema(): Promise<void> {
    if (!this.schema) return;

    if (!this.schemaReady) {
      const schema = this.schema;
      this.schemaReady = (async () => {
        const client = await this.pool.connect();

        try {
          await client.query(`create schema if not exists "${schema}"`);
        } finally {
          client.release();
        }
      })().catch(err => {
        this.schemaReady = null;
        throw err;
      });
    }

    await this.schemaReady;
  }

  private async withClient<T>(
    fn: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    if (this.closed) throw new Error('The database is closed.');
    await this.ensureSchema();
    const client = await this.pool.connect();

    try {
      if (this.schema) {
        await client.query(`set search_path to "${this.schema}"`);
      }

      return await fn(client);
    } finally {
      client.release();
    }
  }
}

async function runQuery<T>(
  client: PoolClient,
  text: string,
  params: readonly SqlValue[],
): Promise<T[]> {
  const res = await client.query({text, values: params.map(param)});

  return (res.rows ?? []) as T[];
}

async function runExec(client: PoolClient, text: string): Promise<void> {
  await client.query(text);
}
