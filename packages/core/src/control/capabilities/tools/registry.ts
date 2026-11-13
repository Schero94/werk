import {commandOutput, commandStop} from './command-jobs.ts';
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
  command_output: commandOutput,
  command_stop: commandStop,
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
