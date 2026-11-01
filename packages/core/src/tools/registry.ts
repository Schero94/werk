import {type ToolSet, tool} from 'ai';

import {type Tool, toolFromDef} from './define-tool.ts';
import {editFile} from './edit-file.ts';
import {listFiles} from './list-files.ts';
import {multiEdit} from './multi-edit.ts';
import {readFile} from './read-file.ts';
import {runCommand} from './run-command.ts';
import {search} from './search.ts';
import {writeFile} from './write-file.ts';

/** Every built-in tool the agent can call, by the name the model sees. */
export const tools = {
  read_file: readFile,
  list_files: listFiles,
  search,
  edit_file: editFile,
  multi_edit: multiEdit,
  write_file: writeFile,
  run_command: runCommand,
};

export type ToolName = keyof typeof tools;

/** Tools by the name the model sees. */
export type Tools = Record<string, Tool>;

export const builtinTools: Tools = Object.fromEntries(
  Object.entries(tools).map(([name, def]) => [
    name,
    toolFromDef(def as Parameters<typeof toolFromDef>[0]),
  ]),
);

/** Size of one tool definition as serialized for the model. */
export function toolDefinitionSize(name: string, t: Tool): number {
  return JSON.stringify({
    name,
    description: t.description,
    input_schema: t.jsonSchema,
  }).length;
}

const definitionChars = new WeakMap<Tools, number>();

/** Size of the tool definitions as serialized for the model: name, description and JSON schema. */
export function toolDefinitionChars(set: Tools = builtinTools): number {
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

/** Tool schemas for the model. There's no `execute`: the session runs tools itself so it can gate them on approval. */
export function modelToolSet(set: Tools = builtinTools): ToolSet {
  return Object.fromEntries(
    Object.entries(set).map(([name, t]) => [
      name,
      tool({description: t.description, inputSchema: t.inputSchema}),
    ]),
  );
}
