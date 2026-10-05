import { generateText, type LanguageModel } from "ai";
import type { Catalog } from "./catalog.ts";
import { configFromCatalog, type ModelConfig, type ProviderOptions } from "./model-config.ts";

/** The cheap, fast model each provider titles threads with. */
export const TITLE_MODELS: Record<string, string> = {
  anthropic: "claude-haiku-4-5",
  openai: "gpt-5.4-nano",
};

export const MAX_TITLE_LENGTH = 60;

/**
 * The model that titles a thread running on `config`: its provider's small model, connected with the same
 * credential and endpoint, or the thread's own model when the provider has none. Reasoning is kept to a minimum.
 */
export function titleModelConfig(catalog: Catalog, config: ModelConfig): ModelConfig {
  const smallId = config.source === "catalog" ? TITLE_MODELS[config.providerId] : undefined;
  const small = smallId ? configFromCatalog(catalog, config.providerId, smallId) : undefined;
  return minimalReasoning(
    small ? { ...small, baseURL: config.baseURL, envKey: config.envKey, credentialId: config.credentialId } : config,
  );
}

/** The model at the level that reasons least, for quick jobs where thinking only adds wait and cost. */
export function minimalReasoning(config: ModelConfig): ModelConfig {
  const { reasoning } = config;
  if (!reasoning) return config;
  // Without a budget the model doesn't think at all; every budget level would turn thinking on.
  if (reasoning.via === "budget") return { ...config, reasoning: null, effort: null };
  if (reasoning.via === "toggle") return { ...config, effort: "off" };
  return { ...config, effort: reasoning.levels[0] ?? null };
}

const SYSTEM = `You name chat threads. Reply with a short title for the conversation the user's first message starts: \
3 to 6 words, sentence case, no quotes, no trailing punctuation, no preamble. Name the task or topic, \
not the user ("Add dark mode toggle", not "User wants dark mode"). Reply in the language of the message.`;

/** A short title for a thread from its first message, or null when the model gave nothing usable. */
export async function generateThreadTitle(opts: {
  model: LanguageModel;
  providerOptions?: ProviderOptions;
  message: string;
  abortSignal?: AbortSignal;
}): Promise<string | null> {
  const { text } = await generateText({
    model: opts.model,
    providerOptions: opts.providerOptions,
    system: SYSTEM,
    // The start of a long message says what it's about; the rest only costs tokens.
    prompt: opts.message.slice(0, 4000),
    // Room for a little reasoning on models that can't turn it off.
    maxOutputTokens: 1000,
    abortSignal: opts.abortSignal ?? AbortSignal.timeout(30_000),
  });
  return cleanTitle(text);
}

/** The first line of a model's reply, without quotes, a "Title:" label or trailing punctuation, capped in length. */
export function cleanTitle(text: string): string | null {
  let line = text.trim().split("\n")[0]?.trim() ?? "";
  line = line.replace(/^(\*\*)?title(\*\*)?:\s*/i, "");
  line = line.replace(/^["'`“”‘’*#\s]+|["'`“”‘’*\s]+$/g, "");
  line = line.replace(/[.。!！:;,]+$/, "").trim();
  if (!line) return null;
  return line.length > MAX_TITLE_LENGTH ? `${line.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…` : line;
}
