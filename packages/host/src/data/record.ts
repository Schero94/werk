/** The account every record belongs to on a desktop that isn't signed in. */
export const LOCAL_ACCOUNT = 'local';

/** What every saved record carries, whatever it holds: its revision and when it last changed. */
export interface RecordMeta {
  /** Goes up by one on every save; a write that names the revision it read fails if another came first. */
  rev: number;
  updatedAt: number;
}

/** A record that follows the user: it carries the account it belongs to. */
export interface AccountMeta extends RecordMeta {
  accountId: string;
}

export type Stamped<T, M extends RecordMeta = RecordMeta> = T & M;

/** A write named the revision it read, and the record has moved on (or gone) since. */
export class RevConflict extends Error {
  constructor(
    readonly kind: string,
    readonly id: string,
    readonly expected: number,
    readonly actual: number | null,
  ) {
    super(
      actual === null
        ? `${kind} ${id} is gone (expected revision ${expected}).`
        : `${kind} ${id} changed meanwhile (expected revision ${expected}, it is at ${actual}).`,
    );

    this.name = 'RevConflict';
  }
}

/** A thread's conversation was written by a host that doesn't own it; its owner runs its turns. */
export class NotThreadOwner extends Error {
  constructor(
    readonly threadId: string,
    readonly owner: string,
  ) {
    super(`Thread ${threadId} runs on another computer (${owner}).`);
    this.name = 'NotThreadOwner';
  }
}
