import { createAnthropic } from "@ai-sdk/anthropic";
import type { Adapter } from "./adapter.ts";

export const anthropic: Adapter = {
  create: (id, { apiKey, baseURL }) => createAnthropic({ apiKey, baseURL })(id),
};
