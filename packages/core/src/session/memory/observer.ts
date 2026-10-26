import { generateText, type ModelMessage } from "ai";
import { ROLE } from "../constants.ts";
import { OBSERVER_SYSTEM, observerPrompt, parseOutput, REFLECTOR_SYSTEM, reflectorPrompt } from "./prompts.ts";
import type { Memory, MemoryModel, MemoryUsage } from "./types.ts";

export interface ObserveInput {
  memory: MemoryModel;
  /** The memory so far, if any. */
  previous?: Memory;
  /** The messages since `previous`, to observe. */
  messages: readonly ModelMessage[];
  /** Above this many tokens, the log is reflected: rewritten shorter. Never, when absent. */
  reflectAboveTokens?: number;
  signal?: AbortSignal;
}

export interface ObserveResult extends Memory {
  reflected: boolean;
  usage: MemoryUsage;
}

/**
 * Runs the Observer on the new messages and appends what it observed to the log; then, if the log has grown too big,
 * the Reflector, which rewrites it shorter.
 */
export async function observe(input: ObserveInput): Promise<ObserveResult> {
  const { previous, messages, reflectAboveTokens } = input;
  const usage: MemoryUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const ask = async (system: string, prompt: string): Promise<Memory> => {
    const result = await generateText({
      model: input.memory.model,
      providerOptions: input.memory.providerOptions,
      system,
      messages: [{ role: ROLE.user, content: prompt }],
      temperature: 0.3,
      abortSignal: input.signal,
    });
    const { inputTokens = 0, outputTokens = 0, inputTokenDetails, outputTokenDetails } = result.totalUsage;
    usage.inputTokens += inputTokens;
    usage.outputTokens += outputTokens;
    usage.cacheReadTokens += inputTokenDetails?.cacheReadTokens ?? 0;
    usage.cacheWriteTokens += inputTokenDetails?.cacheWriteTokens ?? 0;
    // What the reply's text took, without any reasoning before it: the size it adds to the log.
    const tokens = outputTokenDetails?.textTokens ?? outputTokens;
    return { ...parseOutput(result.text), tokens };
  };

  const observed = await ask(OBSERVER_SYSTEM, observerPrompt(previous, messages));
  if (!observed.observations) throw new Error("The Observer wrote no observations");
  const appended = append(previous, observed);
  if (reflectAboveTokens === undefined || appended.tokens <= reflectAboveTokens) {
    return { ...appended, reflected: false, usage };
  }

  const reflection = await ask(REFLECTOR_SYSTEM, reflectorPrompt(appended));
  // A reflection that didn't come out shorter isn't one; keep the log as it was.
  if (!reflection.observations || reflection.tokens >= appended.tokens) return { ...appended, reflected: false, usage };
  return { ...withHints(reflection, appended), reflected: true, usage };
}

/** The new observations after the old ones; the newest hints, or the previous ones where there are none. */
function append(previous: Memory | undefined, observed: Memory): Memory {
  if (!previous) return observed;
  const observations = `${previous.observations}\n\n${observed.observations}`;
  return withHints({ ...observed, observations, tokens: previous.tokens + observed.tokens }, previous);
}

function withHints(memory: Memory, fallback: Memory): Memory {
  const currentTask = memory.currentTask ?? fallback.currentTask;
  const suggestedResponse = memory.suggestedResponse ?? fallback.suggestedResponse;
  return {
    observations: memory.observations,
    tokens: memory.tokens,
    ...(currentTask && { currentTask }),
    ...(suggestedResponse && { suggestedResponse }),
  };
}
