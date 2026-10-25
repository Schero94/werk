import type { LanguageModel } from "ai";
import type { ProviderOptions } from "../../models/model-config.ts";
import type { MEMORY_EVENT } from "../constants.ts";

/** The thread's memory as of its first `covers` messages. */
export interface Observation {
  /** The observation log: dated, timestamped, prioritized lines. */
  observations: string;
  /** The log's size in tokens, as the models that wrote it counted them. */
  tokens: number;
  /** What the agent is working on, per the Observer. */
  currentTask?: string;
  /** A hint for the agent's next message, per the Observer. */
  suggestedResponse?: string;
  /** How many messages, from the first, it covers; always where a turn ended. */
  covers: number;
  /** When the last model call it covers ended, which is when the prompt cache was last refreshed. */
  at: number;
  /** Files the agent read or changed in those turns, with a hash of their content then; "missing" if unreadable. */
  files: Record<string, string>;
}

/** What the Observer and the Reflector write: the log, and their hints for continuing. */
export type Memory = Pick<Observation, "observations" | "tokens" | "currentTask" | "suggestedResponse">;

/** Where a thread resumed from an observation: the model gets the observation, then the history from `from` on. */
export interface Resume {
  /** First message sent verbatim; a turn's user message. */
  from: number;
  /** Index of the message carrying the observation. */
  observation: number;
  /** Files the observation relies on that changed since it was written. */
  changed: string[];
}

/** The model the Observer and the Reflector run on. */
export interface MemoryModel {
  model: LanguageModel;
  providerOptions?: ProviderOptions;
}

export interface MemoryUsage {
  inputTokens: number;
  outputTokens: number;
}

/** What the session reports about its memory, e.g. for logging what observations cost and save. */
export type MemoryEvent =
  | { type: typeof MEMORY_EVENT.observed; covers: number; tokens: number; reflected: boolean; usage: MemoryUsage }
  | { type: typeof MEMORY_EVENT.resumed; from: number; observation: number; idleMs: number; changed: string[] }
  | { type: typeof MEMORY_EVENT.failed; error: string };
