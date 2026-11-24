import {randomUUID} from 'node:crypto';

import type {Batch, CollectionWrite, DataBackend} from './backend';
import {LOCAL_ACCOUNT, RevConflict} from './record';

/**
 * One record that changed: its kind, id, and the revision it's now at; `deleted` when it's gone. A change to an ordered
 * collection's order alone has id `*` and `reordered`.
 */
export interface Change {
  kind: string;
  id: string;
  rev: number;
  deleted?: true;
  reordered?: true;
}

export const ORDER_ID = '*';

/**
 * Where a reader got to in a store's changes. The epoch names this run of the store: a cursor from another run (the
 * server restarted) can't be followed, and the reader loads afresh.
 */
export interface ChangeCursor {
  epoch: string;
  seq: number;
}

export interface ChangesSince {
  changes: Change[];
  cursor: ChangeCursor;
  /** The cursor was from another run or fell out of the kept changes: everything may have changed. */
  reset: boolean;
}

/** How a collection's records are told apart and what they carry beyond their own fields. */
export interface CollectionSpec {
  kind: string;
  /** Account records carry `accountId`; host records (what only means something on this computer) don't. */
  scope: 'account' | 'host';
  /** Whether the order of its records is kept (projects are listed in the user's order). */
  ordered?: boolean;
}

interface Row {
  id: string;
  rev?: number;
  savedAt?: number;
  accountId?: string;
}

/** How many changes are kept for readers that fell behind; one further back loads afresh. */
const KEPT_CHANGES = 2000;

/**
 * Keeps a set of collections in memory and saves what changed to a backend. Callers change records in place (or
 * replace the arrays) and call `commit`; it finds the records whose content changed, gives each the next revision and
 * the time, saves them in one batch, and logs a change for readers that follow along with `changesSince`.
 *
 * Record meta (`rev`, `savedAt`, `accountId`) is the store's: callers read it but never set it.
 */
export class DataStore {
  /** The records as they were last saved, by kind and id, as JSON without their meta. */
  private saved = new Map<string, Map<string, string>>();
  private orders = new Map<string, string>();
  private log: Change[] = [];
  private seq = 0;
  readonly epoch = randomUUID();
  private listeners = new Set<(changes: readonly Change[]) => void>();
  private rows = new Map<string, Row[]>();

  constructor(
    readonly backend: DataBackend,
    readonly specs: readonly CollectionSpec[],
    /** The account new account records belong to. */
    readonly accountId: string = LOCAL_ACCOUNT,
  ) {
    for (const spec of specs) this.reload(spec.kind);
  }

  /** The kind's records, in order; change them in place and `commit`. */
  records<T>(kind: string): T[] {
    const rows = this.rows.get(kind);
    if (!rows) throw new Error(`Unknown collection: ${kind}`);

    return rows as unknown as T[];
  }

  /** Replaces the kind's records, e.g. after filtering some out; commit to save. */
  replace(kind: string, records: readonly unknown[]): void {
    this.records(kind);
    this.rows.set(kind, [...records] as Row[]);
  }

  /** Throws RevConflict when the record isn't at `rev`, for writes that read it earlier. */
  expectRev(kind: string, id: string, rev: number): void {
    const row = this.records<Row>(kind).find(r => r.id === id);
    const actual = row ? (row.rev ?? 0) : null;
    if (actual !== rev) throw new RevConflict(kind, id, rev, actual);
  }

  /** Reads the kind again from the backend, as when another copy of the app saved; logs what differs. */
  reload(kind: string): Change[] {
    const rows = this.backend.load(kind) as Row[];
    const before = this.saved.get(kind) ?? new Map<string, string>();
    const after = new Map<string, string>();
    const changes: Change[] = [];

    for (const row of rows) {
      const body = content(row);
      after.set(row.id, body);
      if (before.get(row.id) !== body)
        changes.push({kind, id: row.id, rev: row.rev ?? 0});
    }

    for (const id of before.keys())
      if (!after.has(id)) changes.push({kind, id, rev: 0, deleted: true});
    this.rows.set(kind, rows);
    this.saved.set(kind, after);
    this.orders.set(kind, rows.map(r => r.id).join('\n'));
    if (this.rows.size === this.specs.length) this.publish(changes);

    return changes;
  }

  /**
   * Saves every record that changed since the last commit, in one batch. Returns the changes, which listeners and
   * `changesSince` also get.
   */
  commit(): Change[] {
    const batch: Record<string, CollectionWrite> = {};
    const changes: Change[] = [];
    const now = Date.now();

    for (const spec of this.specs) {
      const write = this.diff(spec, now, changes);
      if (write) batch[spec.kind] = write;
    }

    if (changes.length === 0 && Object.keys(batch).length === 0) return [];
    this.backend.write(batch as Batch);
    this.publish(changes);

    return changes;
  }

  flush(): Promise<void> {
    return this.backend.flush();
  }

  get cursor(): ChangeCursor {
    return {epoch: this.epoch, seq: this.seq};
  }

  /** The changes after `cursor`, latest revision per record; a reset when it can't be followed. */
  changesSince(cursor: ChangeCursor | null): ChangesSince {
    const oldest = this.seq - this.log.length;
    if (!cursor || cursor.epoch !== this.epoch || cursor.seq < oldest)
      return {changes: [], cursor: this.cursor, reset: true};
    const latest = new Map<string, Change>();

    for (const change of this.log.slice(cursor.seq - oldest))
      latest.set(`${change.kind}\n${change.id}`, change);

    return {changes: [...latest.values()], cursor: this.cursor, reset: false};
  }

  onChange(listener: (changes: readonly Change[]) => void): () => void {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  }

  private diff(
    spec: CollectionSpec,
    now: number,
    changes: Change[],
  ): CollectionWrite | undefined {
    const rows = this.records<Row>(spec.kind);
    const saved = this.saved.get(spec.kind)!;
    const next = new Map<string, string>();
    const put: Row[] = [];

    for (const row of rows) {
      if (spec.scope === 'account' && !row.accountId)
        row.accountId = this.accountId;
      const body = content(row);
      next.set(row.id, body);
      if (saved.get(row.id) === body) continue;
      row.rev = (row.rev ?? 0) + 1;
      row.savedAt = now;
      put.push(row);
      changes.push({kind: spec.kind, id: row.id, rev: row.rev});
    }

    const deleted = [...saved.keys()].filter(id => !next.has(id));
    for (const id of deleted)
      changes.push({kind: spec.kind, id, rev: 0, deleted: true});
    const order = rows.map(r => r.id).join('\n');
    const reordered = spec.ordered && order !== this.orders.get(spec.kind);
    // Added and removed records already say the order changed.
    if (reordered && put.length === 0 && deleted.length === 0)
      changes.push({kind: spec.kind, id: ORDER_ID, rev: 0, reordered: true});
    this.saved.set(spec.kind, next);
    this.orders.set(spec.kind, order);
    if (put.length === 0 && deleted.length === 0 && !reordered) return;

    return {
      put: put.map(r => structuredClone(r)),
      delete: deleted,
      ...(reordered && {order: rows.map(r => r.id)}),
    };
  }

  private publish(changes: readonly Change[]): void {
    if (changes.length === 0) return;
    this.log.push(...changes);
    this.seq += changes.length;
    if (this.log.length > KEPT_CHANGES)
      this.log.splice(0, this.log.length - KEPT_CHANGES);
    for (const listener of this.listeners) listener(changes);
  }
}

/** A record's content as JSON, without the store's meta, to tell whether it changed. */
function content(row: Row): string {
  const {rev: _r, savedAt: _s, ...rest} = row;

  return JSON.stringify(rest);
}
