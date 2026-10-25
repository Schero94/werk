import type { ExtraTools } from "../session/session.ts";
import { builtinTools } from "../tools/registry.ts";
import { catalogTools } from "../tools/tool-catalog.ts";
import { buildSystemPrompt } from "./system-prompt.ts";

/** What every model request starts with, before the conversation: the system prompt and the tool definitions. */
export interface RequestPreamble {
  system: string;
  tools: { name: string; description: string; schema: unknown }[];
}

/**
 * The system prompt and tool definitions a session with these extra tools sends with each model call, for showing
 * what the model sees. The context the session adds lives in the conversation's user messages.
 */
export function requestPreamble(extra: ExtraTools): RequestPreamble {
  const tools = { ...extra.tools, ...catalogTools(extra.deferred ?? []), ...builtinTools };
  return {
    system: buildSystemPrompt(extra.sections, undefined, { catalog: true }),
    tools: Object.entries(tools).map(([name, t]) => ({ name, description: t.description, schema: t.jsonSchema })),
  };
}
