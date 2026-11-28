/** What changed in one collection in one write. Rows are whole records, meta included. */
export interface CollectionWrite {
  put: readonly unknown[];
  delete: readonly string[];
  /**
   * Expected current revisions for records being updated or deleted: when the backend sees a different revision in
   * storage, the write is rejected with `RevConflict` instead of overwriting a concurrent writer.
   */
  expectedRev?: Readonly<Record<string, number>>;
  /**
   * An ordered collection's ids in their order, when the order changed (including rows added or removed). Without it,
   * new rows go last and the rest keep their places.
   */
  order?: readonly string[];
}

/** One write: changes to one or more collections, which a backend saves together or not at all. */
export type Batch = Readonly<Record<string, CollectionWrite>>;

/**
 * Where a data store keeps its records. The store keeps every record in memory and reads from there; the backend only
 * loads them once and saves what changed.
 */
export interface DataBackend {
  /** The collection's rows, in their order; `[]` when it has none. */
  load(kind: string): Promise<unknown[]>;
  write(batch: Batch): Promise<void>;
  /** Changes whenever `kind` is written by any host; 0 when unknown or never written. */
  collectionVersion?(kind: string): Promise<number>;
  /** Next monotonic epoch for change-feed cursors when the backend supports one (e.g. a Postgres sequence). */
  nextEpoch?(): Promise<string>;
  /** Resolves once every write so far is saved. */
  flush(): Promise<void>;
  /** Flushes and lets go of what it holds. */
  close?(): Promise<void>;
}
