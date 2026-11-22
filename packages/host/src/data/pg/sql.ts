import type {PGlite} from '@electric-sql/pglite';

/** A value a query can take: JSON-able values are sent as JSON text, the rest as Postgres reads them. */
export type SqlValue = string | number | boolean | null | object;

/**
 * The one query layer the Postgres backend talks to. It's synchronous because `Storage` is: the host keeps calling
 * stores the way it always has, and PGlite answers on the calling thread anyway. A driver for a Postgres server
 * (Phase 4) needs the async form of the same two calls.
 */
export interface SyncSql {
  /** Runs one statement with `$1`… parameters and gives its rows. */
  query<T = Record<string, unknown>>(
    text: string,
    params?: readonly SqlValue[],
  ): T[];
  /** Runs statements with no parameters, e.g. a migration. */
  exec(text: string): void;
  /** Runs `fn` in a transaction: committed when it returns, rolled back when it throws. Nested calls join the outer one. */
  transaction<T>(fn: () => T): T;
  close(): Promise<void>;
}

/** Opens (or creates) a PGlite database in `dir`; in memory when `dir` is absent. */
export async function openPglite(dir?: string): Promise<SyncSql> {
  // Loaded only when a database is used, so the app doesn't load PGlite unless the `database` flag is on.
  const {PGlite} = await import('@electric-sql/pglite');
  const db = await PGlite.create(dir);

  return new PgliteSql(db, await import('@electric-sql/pglite'));
}

type PgliteModule = typeof import('@electric-sql/pglite');

interface Message {
  name: string;
  message?: string;
}

class PgliteSql implements SyncSql {
  private depth = 0;

  constructor(
    private readonly db: PGlite,
    private readonly pg: PgliteModule,
  ) {}

  query<T>(text: string, params: readonly SqlValue[] = []): T[] {
    const {serialize} = this.pg.protocol;

    return this.run<T>([
      serialize.parse({text, types: []}),
      serialize.bind({values: params.map(param)}),
      serialize.describe({type: 'P'}),
      serialize.execute({}),
      serialize.sync(),
    ]);
  }

  exec(text: string): void {
    this.run([this.pg.protocol.serialize.query(text)]);
  }

  transaction<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.exec('begin');
    this.depth++;

    try {
      const result = fn();
      this.exec('commit');

      return result;
    } catch (err) {
      this.exec('rollback');
      throw err;
    } finally {
      this.depth--;
    }
  }

  close(): Promise<void> {
    this.closed = true;

    return this.db.close();
  }

  private closed = false;

  private run<T>(parts: Uint8Array[]): T[] {
    // PGlite fails deep inside, and later, when used after closing; this says so where it happens.
    if (this.closed) throw new Error('The database is closed.');
    const message = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;

    for (const p of parts) {
      message.set(p, at);
      at += p.length;
    }

    const messages: Message[] = [];
    new this.pg.protocol.Parser().parse(
      this.db.execProtocolRawSync(message),
      m => messages.push(m as Message),
    );

    const error = messages.find(m => m.name === 'error');
    if (error) throw new Error(error.message ?? 'Database error');
    const results = this.pg.parse.parseResults(
      messages as never,
      this.pg.types.parsers as never,
    );

    return (results.at(-1)?.rows ?? []) as T[];
  }
}

function param(value: SqlValue): string | null {
  if (value === null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 't' : 'f';
  if (typeof value === 'number') return String(value);

  return JSON.stringify(value);
}
