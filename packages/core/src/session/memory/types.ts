import type { Observation } from "@rokura/protocol";
import type { LanguageModel } from "ai";
import type { ProviderOptions } from "../../models/model-config.ts";
import type { MEMORY_EVENT } from "../constants.ts";

/** The marks the memory leaves on the history; shared with the apps that show them. */
export type { Observation, Resume } from "@rokura/protocol";

/** What the Observer and the Reflector write: the log, and their hints for continuing. */
export type Memory = Pick<Observation, "observations" | "tokens" | "currentTask" | "suggestedResponse">;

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
