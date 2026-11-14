/** The watch's limits in one place, so tests and a later settings page see the same numbers. */
export const WATCH_LIMITS = {
  /** Background suggestions that may reach the store per thread, and per day overall. */
  perThread: 3,
  perDay: 20,
  /**
   * The agent's own writes per day, across threads. They have no per-thread cap: each is a deliberate call the user
   * can see and undo. Past this, they still reach the user, as cards, so a runaway loop can't fill memory unseen.
   */
  agentPerDay: 100,
  /** Past this many pending proposals, background sources wait for the user to catch up. The agent's don't. */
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
  /**
   * Conversations a guess, or a fact about where code lives, must show up in before it becomes memory. What the user
   * said, a correction, a gotcha and a convention read from a file or command are kept on first sight.
   */
  repeatThreads: 2,
  /** Signals (candidates seen but not saved yet) kept, the newest; one seen in a single conversation for this many days. */
  keepSignals: 400,
  signalDays: 45,
  /** Signals shown to the classifier next to memory, so a rewording is matched to what it restates. */
  signalsForModel: 40,
  /** Conversations remembered per entry as having shown it. */
  keepThreads: 20,
  /** How long until an entry nothing has touched counts for less when ranking what to recall. */
  fadeMs: 90 * 24 * 60 * 60_000,
} as const;
