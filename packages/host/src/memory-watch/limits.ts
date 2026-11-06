/** The watch's limits in one place, so tests and a later settings page see the same numbers. */
export const WATCH_LIMITS = {
  /** Candidates that may reach the store per thread, and per day overall. */
  perThread: 3,
  perDay: 20,
  /** Past this many pending proposals, background sources wait for the user to catch up. */
  inboxCap: 15,
  maxChars: 140,
  /** All of a candidate's details together, as `key: value` lines. */
  maxDetailChars: 400,
  minWords: 3,
  /** Word overlap at which, without a classifier, a candidate counts as restating an entry. */
  similar: 0.7,
  /** A source whose suggestions are rejected more often than this, over at least `throttleAfter` answers, is paused. */
  throttleRate: 0.5,
  throttleAfter: 6,
  /** A thread is reviewed once idle this long, and only with at least `reviewTurns` new turns. */
  idleMs: 10 * 60_000,
  reviewTurns: 2,
  /** How soon after the user redirects the agent the thread is reviewed. */
  redirectionDelayMs: 30_000,
  /** Fail→pass: commands longer than this, or pipelines, are task-specific rather than gotchas. */
  maxCommandChars: 60,
  transcriptChars: 12_000,
  /** Memory entries shown to the classifier and the review. */
  memoryForModel: 200,
  keepDecisions: 500,
  keepTombstones: 1000,
} as const;
