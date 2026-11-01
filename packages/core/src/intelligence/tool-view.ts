import {type FlexibleSchema, type ToolSet, tool} from 'ai';

/**
 * A tool as the model sees it: its description and how to call it, never how it runs. Runnable tools
 * (control/capabilities) are a superset, so the intelligence plane can describe tools without being able to run them.
 */
export interface ToolSpec {
  description: string;
  /** The input schema handed to the AI SDK: a zod schema or a `jsonSchema()` wrapper. */
  inputSchema: FlexibleSchema<unknown>;
  /** The input schema as JSON Schema, for measuring the tool definitions' share of the context. */
  jsonSchema: unknown;
  /** Checks the model's input. MCP tools leave validation to their server. */
  parse(
    input: unknown,
  ): {ok: true; input: unknown} | {ok: false; error: string};
  /** The workspace files a call reads or changes, from its parsed input. */
  files?: (input: unknown) => string[];
}

/** Tool specs by the name the model sees. */
export type ToolSpecs = Readonly<Record<string, ToolSpec>>;

/** Size of one tool definition as serialized for the model. */
export function toolDefinitionSize(name: string, t: ToolSpec): number {
  return JSON.stringify({
    name,
    description: t.description,
    input_schema: t.jsonSchema,
  }).length;
}

const definitionChars = new WeakMap<ToolSpecs, number>();

/** Size of the tool definitions as serialized for the model: name, description and JSON schema. */
export function toolDefinitionChars(set: ToolSpecs): number {
  let chars = definitionChars.get(set);

  if (chars === undefined) {
    chars = Object.entries(set).reduce(
      (sum, [name, t]) => sum + toolDefinitionSize(name, t),
      0,
    );

    definitionChars.set(set, chars);
  }

  return chars;
}

/** Tool schemas for the model. There's no `execute`: the control plane runs tools itself so it can gate them on approval. */
export function modelToolSet(set: ToolSpecs): ToolSet {
  return Object.fromEntries(
    Object.entries(set).map(([name, t]) => [
      name,
      tool({description: t.description, inputSchema: t.inputSchema}),
    ]),
  );
}
