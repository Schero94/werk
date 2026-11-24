/** What changed in one collection in one write. Rows are whole records, meta included. */
export interface CollectionWrite {
  put: readonly unknown[];
  delete: readonly string[];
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
 * loads them once and saves what changed. A file backend saves before `write` returns; a database backend may queue
 * the write and finish it by `flush`.
 */
export interface DataBackend {
  /** The collection's rows, in their order; `[]` when it has none. */
  load(kind: string): unknown[];
  write(batch: Batch): void;
  /** Resolves once every write so far is saved. */
  flush(): Promise<void>;
  /** Flushes and lets go of what it holds. */
  close?(): Promise<void>;
}
