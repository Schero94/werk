import {z} from 'zod';

/**
 * Long-term memory: stable facts every future thread sees, kept as records in a `MemoryStore` the host owns. Unlike
 * observational memory (`memory.ts`), which belongs to one thread, these outlive threads. The store is the source of
 * truth; Markdown is only how entries are shown to the model and exported.
 */

export const MAX_MEMORY_TEXT = 500;
export const MAX_MEMORY_TOPIC = 60;
/** What the summary should stay under; older entries may be longer, up to `MAX_MEMORY_TEXT`. */
export const MEMORY_SUMMARY_CHARS = 140;
export const MAX_MEMORY_DETAILS = 12;

/** One exact detail behind an entry's summary: an id, a version, a date, a name. */
export const MemoryDetail = z.object({
  key: z.string().trim().min(1).max(40),
  value: z.string().trim().min(1).max(200),
});
export type MemoryDetail = z.infer<typeof MemoryDetail>;

/** An entry's details as plain text, for search and the secret scan. */
export const memoryDetailsText = (
  details: readonly MemoryDetail[] | undefined,
) => (details ?? []).map(d => `${d.key}: ${d.value}`).join('\n');

/**
 * Whose memory: the user's own, for every project; a repository's, keyed on its canonical remote so clones,
 * worktrees and machines share it; or a project's, for folders without a remote.
 */
export const MemoryScope = z.discriminatedUnion('kind', [
  z.object({kind: z.literal('user')}),
  z.object({kind: z.literal('repo'), remote: z.string().min(1).max(500)}),
  z.object({kind: z.literal('project'), projectId: z.string().min(1).max(100)}),
]);
export type MemoryScope = z.infer<typeof MemoryScope>;

/** One string per scope, for indexing and comparing. */
export function memoryScopeKey(scope: MemoryScope): string {
  if (scope.kind === 'user') return 'user';
  if (scope.kind === 'repo') return `repo:${scope.remote}`;

  return `project:${scope.projectId}`;
}

/** Who said it: the user, the agent concluding it, or text from a tool result (which could be anyone's). */
export const MemoryOrigin = z.enum(['user', 'agent', 'tool']);
export type MemoryOrigin = z.infer<typeof MemoryOrigin>;

/** `observed`: seen or stated directly. `inferred`: concluded from other things. */
export const MemoryConfidence = z.enum(['observed', 'inferred']);
export type MemoryConfidence = z.infer<typeof MemoryConfidence>;

export const MemoryStatus = z.enum(['active', 'stale']);
export type MemoryStatus = z.infer<typeof MemoryStatus>;

/** What an entry says, as written or edited. */
export const MemoryFields = z.object({
  /** A plain-language summary a person reads at a glance. */
  text: z.string().trim().min(1).max(MAX_MEMORY_TEXT),
  /** The exact details behind it, as key/value pairs; absent on older entries. */
  details: z.array(MemoryDetail).max(MAX_MEMORY_DETAILS).optional(),
  /** Groups entries, e.g. "testing"; "general" when absent. */
  topic: z
    .string()
    .trim()
    .min(1)
    .max(MAX_MEMORY_TOPIC)
    .regex(/^[a-z0-9][a-z0-9-]*$/, 'Topics are lowercase words joined by -.')
    .optional(),
  confidence: MemoryConfidence,
  pinned: z.boolean().optional(),
  /** When it stops being shown, in ms since the epoch. */
  expires: z.number().int().positive().optional(),
  /** Ids of related entries. */
  links: z.array(z.string().max(100)).max(20).optional(),
});
export type MemoryFields = z.infer<typeof MemoryFields>;

export interface MemoryEntry extends MemoryFields {
  id: string;
  scope: MemoryScope;
  topic: string;
  /** Where it came from: `thread:<id>`, `dream:<id>` or `user`. */
  source: string;
  origin: MemoryOrigin;
  status: MemoryStatus;
  createdAt: number;
  updatedAt: number;
  /** Starts at 1 and goes up with every change; history keeps each one. */
  version: number;
}

/** Who made a change: the user, or what acted for them. */
export type MemoryActor = 'user' | `thread:${string}` | `dream:${string}`;

/** One change to an entry. `after` is null when it was removed; `before` is null when it was added. */
export interface MemoryRevision {
  entryId: string;
  version: number;
  before: MemoryEntry | null;
  after: MemoryEntry | null;
  actor: MemoryActor;
  reason?: string;
  at: number;
}

export const MemoryChange = z.discriminatedUnion('kind', [
  z.object({kind: z.literal('add'), fields: MemoryFields}),
  z.object({
    kind: z.literal('update'),
    entryId: z.string().max(100),
    fields: MemoryFields.partial(),
    status: MemoryStatus.optional(),
  }),
  z.object({kind: z.literal('remove'), entryId: z.string().max(100)}),
]);
export type MemoryChange = z.infer<typeof MemoryChange>;

/** A change waiting for the user's approval. Nothing reaches memory without one, except by an explicit rule. */
export const MemoryProposalInput = z.object({
  scope: MemoryScope,
  change: MemoryChange,
  source: z.string().min(1).max(200),
  origin: MemoryOrigin,
  /** Why it's worth remembering, shown on the card. */
  reason: z.string().max(1000).optional(),
});
export type MemoryProposalInput = z.infer<typeof MemoryProposalInput>;

export interface MemoryProposal extends MemoryProposalInput {
  id: string;
  createdAt: number;
  status: 'pending' | 'approved' | 'rejected';
  decidedAt?: number;
}

export const MemoryQuery = z.object({
  scopes: z.array(MemoryScope).min(1).max(10),
  /** Words to look for; every entry of the scopes when absent. */
  text: z.string().max(500).optional(),
  /** Includes stale and expired entries. */
  all: z.boolean().optional(),
  limit: z.number().int().min(1).max(500).optional(),
});
export type MemoryQuery = z.infer<typeof MemoryQuery>;

/** Thrown when a write would save something that looks like a secret. */
export class MemorySecretError extends Error {
  constructor(readonly kinds: string[]) {
    super(
      `Not saved: it looks like it contains a secret (${kinds.join(', ')}).`,
    );

    this.name = 'MemorySecretError';
  }
}

/**
 * Where long-term memory lives. Every backend (JSON files on desktop, a database on a cloud host) behaves the same;
 * calls are async so a remote one fits. Writes refuse text that looks like a secret.
 */
export interface MemoryStore {
  /** Entries matching the query, pinned first, then the most recently changed. */
  find(query: MemoryQuery): Promise<MemoryEntry[]>;
  get(entryId: string): Promise<MemoryEntry | undefined>;
  propose(input: MemoryProposalInput): Promise<MemoryProposal>;
  /** Pending proposals, oldest first; for some scopes only when given. */
  proposals(scopes?: MemoryScope[]): Promise<MemoryProposal[]>;
  /** Applies a pending proposal; returns the entry it added or changed, or null when it removed one. */
  approve(
    proposalId: string,
    actor: MemoryActor,
    revised?: MemoryChange,
  ): Promise<MemoryEntry | null>;
  reject(proposalId: string): Promise<void>;
  /** A change made directly, e.g. by the user in the Memory view. */
  apply(
    scope: MemoryScope,
    change: MemoryChange,
    actor: MemoryActor,
    reason?: string,
  ): Promise<MemoryEntry | null>;
  /** Calls `listener` after every change to entries or proposals; returns a function that stops it. */
  watch(listener: () => void): () => void;
  /** Every change to an entry, oldest first. */
  history(entryId: string): Promise<MemoryRevision[]>;
  /** Puts an entry back as it was at `version`, as a new change; brings back a removed one. */
  revert(
    entryId: string,
    version: number,
    actor: MemoryActor,
  ): Promise<MemoryEntry | null>;
}
