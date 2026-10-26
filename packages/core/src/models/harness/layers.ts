import type { JSONObject } from "@ai-sdk/provider";
import type { ModelConfig } from "../model-config.ts";
import type { ModelHarnessLayer } from "./harness.ts";

/** Applies to every model. */
export const base: ModelHarnessLayer = {
  name: "base",
  match: {},
  // OpenAI routes on a prompt cache key; other providers ignore the option.
  request: (options, { cacheKey }) => ({ ...options, openai: { promptCacheKey: cacheKey, ...options.openai } }),
  // On a small window, a fixed token floor would only be reached when the window is nearly full; a quarter of it is.
  memory: (policy, { contextWindow }) =>
    contextWindow ? { ...policy, minTokens: Math.min(policy.minTokens, Math.floor(contextWindow / 4)) } : policy,
};

export const anthropic: ModelHarnessLayer = {
  name: "anthropic",
  match: { adapter: "anthropic" },
  // Anthropic only caches when asked. A request-level cache point makes it cache the whole prompt
  // (tools, system, messages) and move the point forward on every call.
  providerOptions: (config, prev) => ({
    ...prev,
    anthropic: { ...prev.anthropic, cacheControl: { type: "ephemeral" }, ...thinking(config) },
  }),
  // The tools and system prompt rarely change, so they get a cache point of their own that lasts an hour: after a
  // break longer than the conversation's 5 minutes, only the conversation is cached again. Hour-long points must come
  // before 5-minute ones, which the request-level point at the end always does.
  systemMessage: (message) => ({
    ...message,
    providerOptions: {
      ...message.providerOptions,
      anthropic: { ...message.providerOptions?.anthropic, cacheControl: { type: "ephemeral", ttl: "1h" } },
    },
  }),
};

export const openai: ModelHarnessLayer = {
  name: "openai",
  match: { adapter: "openai" },
  providerOptions: ({ reasoning, effort }, prev) =>
    reasoning?.via === "effort" && effort ? { ...prev, openai: { ...prev.openai, reasoningEffort: effort } } : prev,
};

export const openaiCompatible: ModelHarnessLayer = {
  name: "openai-compatible",
  match: { adapter: "openai-compatible" },
  // Most compatible servers ignore unknown options, and those that support effort use this field.
  providerOptions: ({ reasoning, effort }, prev) =>
    reasoning?.via === "effort" && effort
      ? { ...prev, openaiCompatible: { ...prev.openaiCompatible, reasoningEffort: effort } }
      : prev,
};

function thinking({ reasoning, effort, maxOutput }: ModelConfig): JSONObject {
  if (!reasoning || !effort) return {};
  if (reasoning.via === "effort") {
    // Models that offer xhigh/max are the ones with adaptive thinking; older effort models don't accept it.
    const adaptive = reasoning.levels.includes("xhigh") || reasoning.levels.includes("max");
    return { effort, ...(adaptive ? { thinking: { type: "adaptive" } } : {}) };
  }
  if (reasoning.via === "budget") {
    const budget = reasoning.budgets?.[reasoning.levels.indexOf(effort)];
    // Anthropic rejects a budget that isn't below the output cap.
    if (budget && (maxOutput === 0 || budget < maxOutput))
      return { thinking: { type: "enabled", budgetTokens: budget } };
    return {};
  }
  return { thinking: { type: effort === "on" ? "adaptive" : "disabled" } };
}
