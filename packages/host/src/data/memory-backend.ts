import type {Batch, DataBackend} from './backend';

/**
 * Keeps records in memory only, copying them in and out as a database would. Tests use it, and it's the reference the
 * other backends' contract suite is checked against.
 */
export class MemoryBackend implements DataBackend {
  private readonly kinds = new Map<string, Map<string, unknown>>();
  /** How many writes it took, for tests that check a change saves once. */
  writes = 0;

  constructor(seed: Readonly<Record<string, readonly {id: string}[]>> = {}) {
    for (const [kind, rows] of Object.entries(seed))
      this.kinds.set(kind, new Map(rows.map(r => [r.id, structuredClone(r)])));
  }

  load(kind: string): unknown[] {
    return [...(this.kinds.get(kind)?.values() ?? [])].map(r =>
      structuredClone(r),
    );
  }

  write(batch: Batch): void {
    this.writes++;

    for (const [kind, write] of Object.entries(batch)) {
      const rows = this.kinds.get(kind) ?? new Map<string, unknown>();
      for (const id of write.delete) rows.delete(id);

      for (const row of write.put)
        rows.set((row as {id: string}).id, structuredClone(row));

      if (write.order) {
        const ordered = new Map<string, unknown>();

        for (const id of write.order) {
          const row = rows.get(id);
          if (row !== undefined) ordered.set(id, row);
        }

        this.kinds.set(kind, ordered);
      } else this.kinds.set(kind, rows);
    }
  }

  flush(): Promise<void> {
    return Promise.resolve();
  }
}
