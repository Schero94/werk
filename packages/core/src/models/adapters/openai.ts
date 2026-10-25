import { createOpenAI } from "@ai-sdk/openai";
import type { Adapter } from "./adapter.ts";

export const openai: Adapter = {
  create: (id, { apiKey, baseURL }) => createOpenAI({ apiKey, baseURL })(id),
};
