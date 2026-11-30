import {createRequire} from 'node:module';
import {Worker} from 'node:worker_threads';

/** A value a query can take: JSON-able values are sent as JSON text, the rest as Postgres reads them. */
export type SqlValue = string | number | boolean | null | object;

/**
 * The one async query layer the Postgres backend talks to. Implemented by PGlite (in a worker thread) on desktop and
 * `pg` on a Postgres server, so both share the exact same SQL and storage code without blocking the event loop.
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

interface SerializedError {
  message: string;
  name?: string;
  stack?: string;
  code?: string;
  detail?: string;
  hint?: string;
  constraint?: string;
  table?: string;
  column?: string;
  severity?: string;
}

type WorkerRequest =
  | {id: number; op: 'query'; text: string; params: (string | null)[]}
  | {id: number; op: 'exec'; text: string}
  | {id: number; op: 'close'};

type WorkerResponse =
  | {type: 'ready'}
  | {type: 'init-error'; error: SerializedError}
  | {id: number; ok: true; rows?: unknown[]}
  | {id: number; ok: false; error: SerializedError};

/**
 * Worker script evaluated via `worker_threads` (`eval: true`) so PGlite's Emscripten WASM executes off the host's main
 * event loop without needing a separate bundler entry point or asar path resolution.
 */
const PGLITE_WORKER_SCRIPT = `'use strict';
const {parentPort, workerData} = require('node:worker_threads');
const {PGlite} = require(workerData.pglitePath);

function serializeError(err) {
  if (!err || typeof err !== 'object') return {message: String(err)};
  const out = {message: typeof err.message === 'string' ? err.message : String(err)};
  for (const key of ['name', 'stack', 'code', 'detail', 'hint', 'constraint', 'table', 'column', 'severity']) {
    if (typeof err[key] === 'string') out[key] = err[key];
  }
  return out;
}

(async () => {
  let db;
  try {
    db = workerData.dir
      ? await PGlite.create({dataDir: workerData.dir, relaxedDurability: true})
      : await PGlite.create();
    await db.query("select set_config('app.account_id', 'local', false)");
  } catch (err) {
    parentPort.postMessage({type: 'init-error', error: serializeError(err)});
    return;
  }

  let chain = Promise.resolve();
  parentPort.on('message', msg => {
    chain = chain.then(async () => {
      try {
        if (msg.op === 'query') {
          const res = await db.query(msg.text, msg.params);
          parentPort.postMessage({id: msg.id, ok: true, rows: res.rows});
        } else if (msg.op === 'exec') {
          await db.exec(msg.text);
          parentPort.postMessage({id: msg.id, ok: true});
        } else if (msg.op === 'close') {
          if (workerData.dir) {
            await db.exec('CHECKPOINT').catch(() => {});
          }
          await db.close();
          parentPort.postMessage({id: msg.id, ok: true});
        }
      } catch (err) {
        parentPort.postMessage({id: msg.id, ok: false, error: serializeError(err)});
      }
    });
  });

  parentPort.postMessage({type: 'ready'});
})();
`;

function deserializeError(raw: SerializedError): Error {
  const err = new Error(raw.message) as Error & Record<string, unknown>;
  if (raw.name) err.name = raw.name;
  if (raw.stack) err.stack = raw.stack;
  if (raw.code) err.code = raw.code;
  if (raw.detail) err.detail = raw.detail;
  if (raw.hint) err.hint = raw.hint;
  if (raw.constraint) err.constraint = raw.constraint;
  if (raw.table) err.table = raw.table;
  if (raw.column) err.column = raw.column;
  if (raw.severity) err.severity = raw.severity;

  return err;
}

let cachedPglitePath: string | undefined;

function resolvePglitePath(): string {
  if (!cachedPglitePath) {
    const req = createRequire(import.meta.url);
    cachedPglitePath = req.resolve('@electric-sql/pglite');
  }

  return cachedPglitePath;
}

/** Opens (or creates) a PGlite database in `dir` on a dedicated worker thread; in memory when `dir` is absent. */
export async function openPglite(dir?: string): Promise<Sql> {
  const pglitePath = resolvePglitePath();
  const worker = new Worker(PGLITE_WORKER_SCRIPT, {
    eval: true,
    workerData: {dir, pglitePath},
  });

  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      worker.off('message', onMessage);
      worker.off('error', onError);
      worker.off('exit', onExit);
    };

    const onMessage = (msg: WorkerResponse) => {
      if ('type' in msg && msg.type === 'ready') {
        cleanup();
        resolve();
      } else if ('type' in msg && msg.type === 'init-error') {
        cleanup();
        void worker.terminate();
        reject(deserializeError(msg.error));
      }
    };

    const onError = (err: Error) => {
      cleanup();
      void worker.terminate();
      reject(err);
    };

    const onExit = (code: number) => {
      cleanup();
      reject(
        new Error(`The database worker exited during startup (code ${code}).`),
      );
    };

    worker.on('message', onMessage);
    worker.on('error', onError);
    worker.on('exit', onExit);
  });

  return new WorkerPgliteSql(worker);
}

class WorkerPgliteSql implements Sql {
  private closed = false;
  private exited = false;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    {resolve: (rows: unknown) => void; reject: (err: Error) => void}
  >();

  /** Serialises statements and transactions on this single PGlite connection so concurrent calls never interleave BEGIN/COMMIT. */
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly worker: Worker) {
    // Allow process exit when idle; individual in-flight requests ref() the worker until they reply.
    this.worker.unref();

    this.worker.on('message', (msg: WorkerResponse) => {
      if (!('id' in msg)) return;
      const waiting = this.pending.get(msg.id);
      if (!waiting) return;
      this.pending.delete(msg.id);
      if (this.pending.size === 0) this.worker.unref();

      if (msg.ok) waiting.resolve(msg.rows);
      else waiting.reject(deserializeError(msg.error));
    });

    const onDown = (err: Error) => {
      this.exited = true;
      this.closed = true;
      for (const waiting of this.pending.values()) waiting.reject(err);
      this.pending.clear();
    };

    this.worker.on('error', err => onDown(err));
    this.worker.on('exit', code => {
      if (this.exited) return;
      onDown(
        new Error(`The database worker stopped unexpectedly (code ${code}).`),
      );
    });
  }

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
    if (this.closed) return;
    this.closed = true;

    if (!this.exited) {
      try {
        await this.send({id: this.nextId++, op: 'close'});
      } catch {
        // Worker may have exited while closing.
      }
    }

    this.exited = true;
    await this.worker.terminate();
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => {});

    return next;
  }

  private send<T>(req: WorkerRequest): Promise<T> {
    if (this.exited)
      return Promise.reject(new Error('The database is closed.'));

    return new Promise<T>((resolve, reject) => {
      if (this.pending.size === 0) this.worker.ref();
      this.pending.set(req.id, {
        resolve: resolve as (rows: unknown) => void,
        reject,
      });

      this.worker.postMessage(req);
    });
  }

  private runQuery<T>(text: string, params: readonly SqlValue[]): Promise<T[]> {
    if (this.closed)
      return Promise.reject(new Error('The database is closed.'));

    return this.send<T[]>({
      id: this.nextId++,
      op: 'query',
      text,
      params: params.map(param),
    });
  }

  private async runExec(text: string): Promise<void> {
    if (this.closed) throw new Error('The database is closed.');
    await this.send<void>({id: this.nextId++, op: 'exec', text});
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
