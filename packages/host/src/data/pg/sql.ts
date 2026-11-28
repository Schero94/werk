import type {PGlite} from '@electric-sql/pglite';

/** A value a query can take: JSON-able values are sent as JSON text, the rest as Postgres reads them. */
export type SqlValue = string | number | boolean | null | object;

/**
 * The one async query layer the Postgres backend talks to. Implemented by PGlite on desktop and `pg` on a Postgres
 * server, so both share the exact same SQL and storage code without blocking the event loop.
 */
export interface Sql {
  /** Runs one statement with `$1`… parameters and gives its rows. */
  query<T = Record<string, unknown>>(
    text: string,
    params?: readonly SqlValue[],
  ): Promise<T[]>;
  /** Runs statements with no parameters, e.g. a migration. */
  exec(text: string): Promise<void>;
  /** Runs `fn` in a transaction: committed when it resolves, rolled back when it rejects. Nested calls join the outer one. */
  transaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Opens (or creates) a PGlite database in `dir`; in memory when `dir` is absent. */
export async function openPglite(dir?: string): Promise<Sql> {
  // Loaded only when a database is used, so the app doesn't load PGlite unless the `database` flag is on.
  const {PGlite} = await import('@electric-sql/pglite');
  const db = await PGlite.create(dir);
  // Set the session tenant to 'local' so RLS policies allow single-user desktop queries cleanly.
  await db.query("select set_config('app.account_id', 'local', false)");

  return new PgliteSql(db);
}

class PgliteSql implements Sql {
  private closed = false;
  /** Serialises statements and transactions on this single PGlite connection so concurrent calls never interleave BEGIN/COMMIT. */
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly db: PGlite) {}

  query<T = Record<string, unknown>>(
    text: string,
    params: readonly SqlValue[] = [],
  ): Promise<T[]> {
    return this.enqueue(() => this.runQuery<T>(text, params));
  }

  exec(text: string): Promise<void> {
    return this.enqueue(() => this.runExec(text));
  }

  transaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      await this.runExec('begin');

      const tx: Sql = {
        query: <R = Record<string, unknown>>(
          text: string,
          params: readonly SqlValue[] = [],
        ) => this.runQuery<R>(text, params),
        exec: (text: string) => this.runExec(text),
        transaction: <R>(inner: (nested: Sql) => Promise<R>) => inner(tx),
        close: () => Promise.resolve(),
      };

      try {
        const result = await fn(tx);
        await this.runExec('commit');

        return result;
      } catch (err) {
        await this.runExec('rollback').catch(() => {});
        throw err;
      }
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    await this.tail.catch(() => {});
    this.closed = true;
    await this.db.close();
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => {});

    return next;
  }

  private async runQuery<T>(
    text: string,
    params: readonly SqlValue[],
  ): Promise<T[]> {
    if (this.closed) throw new Error('The database is closed.');
    const res = await this.db.query<T>(text, params.map(param));

    return res.rows;
  }

  private async runExec(text: string): Promise<void> {
    if (this.closed) throw new Error('The database is closed.');
    await this.db.exec(text);
  }
}

/** A query parameter as Postgres's text format takes it. */
export function param(value: SqlValue): string | null {
  if (value === null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 't' : 'f';
  if (typeof value === 'number') return String(value);

  return JSON.stringify(value);
}
