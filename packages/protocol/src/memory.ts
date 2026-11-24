/**
 * Observational memory's marks on a thread's history, shared by the session that writes them and the apps that show
 * them. They live under `providerOptions.rokura` of the messages, so they're saved with the history and never reach a
 * provider (providers only read their own key).
 */

/** The thread's memory as of its first `covers` messages, on the last message of the turn it was written after. */
export interface Observation {
  /** The observation log: dated, timestamped, prioritized lines. */
  observations: string;
  /** The log's size in tokens, as the models that wrote it counted them. */
  tokens: number;
  /** What the agent is working on, per the Observer. */
  currentTask?: string;
  /** A hint for the agent's next message, per the Observer. */
  suggestedResponse?: string;
  /**
   * The reference the whole task leans on, per the Observer: the plan as a checklist and the commands that work.
   * Replaced when it changes rather than appended to, and never rewritten with the log. Absent in older ones.
   */
  workingSet?: string;
  /**
   * While the Reflector is shortening the log a part at a time, over several observations: how many characters from
   * the start of `observations` it has already rewritten, so the next part starts after them and nothing is squeezed
   * twice in one round. Absent when no round is under way.
   */
  reflecting?: number;
  /** How many messages, from the first, it covers: where a turn ended, or mid-turn, where a step's tool results ended. */
  covers: number;
  /** When the last model call it covers ended, which is when the prompt cache was last refreshed. */
  at: number;
  /** Files the agent read or changed in those turns, with a hash of their content then; "missing" if unreadable. */
  files: Record<string, string>;
  /** Whether the Reflector rewrote the log this time, because it had grown too big. */
  reflected?: boolean;
  /** What writing it took: the Observer's call, and the Reflector's when it ran. Cache tokens are absent in older ones. */
  usage?: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
  };
  /** The id of the model that wrote it, e.g. "anthropic/claude-haiku-4-5"; absent when it was the thread's own. */
  model?: string;
  /**
   * The id of the thread's model when it was written, whose prompt cache `at` dates; after a switch to another model,
   * that cache is no use. Absent in older ones.
   */
  cacheModel?: string;
}

/**
 * From here on, the model gets the observation, then the history from `from` on. On a turn's user message; or mid-turn,
 * on the tool message the observation ends with, when a long turn continued from observations of its own work.
 */
export interface Resume {
  /** First message sent verbatim: a turn's user message, or mid-turn, the message after the observed tool results. */
  from: number;
  /** Index of the message carrying the observation. */
  observation: number;
  /** Files the observation relies on that changed since it was written. */
  changed: string[];
}

export interface MemoryMarks {
  /** On user messages: when they were sent. */
  at?: number;
  observation?: Observation;
  resume?: Resume;
  steered?: boolean;
  /** On user messages the app wrote for the user (commit, continue): the intent's kind. Not the user's own words. */
  app?: string;
}

/** The memory marks on a message; empty when it has none. */
export function memoryMarks(
  message: {providerOptions?: unknown} | undefined,
): MemoryMarks {
  return (
    (message?.providerOptions as {rokura?: MemoryMarks} | undefined)?.rokura ??
    {}
  );
}
