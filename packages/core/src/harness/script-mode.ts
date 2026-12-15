import type {ToolProvider} from '../control/capabilities/providers.ts';
import {runScriptTool} from '../control/capabilities/tools/run-script.ts';
import type {ToolNamespace} from '../control/capabilities/tools/tool-catalog.ts';

const SCRIPT_MODE_BODY =
  'Use `run_script` for all file reads, listings, searches, edits, image viewing (`fs.readImage`), shell commands, and multi-step MCP calls: run the whole workflow in one JS program (`fs.list`, `fs.read`, `fs.readImage`, `fs.search`, `fs.edit`, `fs.multiEdit`, `fs.batchEdit`, `fs.write`, `sh`, and `call`/`ns.tool`) using `Promise.all` for independent calls. Never return whole file contents or raw API pages from `run_script`; keep raw data in `state`, extract only the relevant snippets/counts, and perform edits and verification inside the script.';

/**
 * Script mode: `run_script` in place of the built-in file and command tools, with its guidance. `namespaces` are the
 * services its scripts can call, `liveNamespaces` the ones connected since the session started.
 */
export function scriptModeProvider(
  opts: {
    namespaces?: readonly ToolNamespace[];
    liveNamespaces?: () => readonly ToolNamespace[];
  } = {},
): ToolProvider {
  return {
    omitBuiltins: true,
    tools: {
      run_script: runScriptTool({
        namespaces: [...(opts.namespaces ?? [])],
        ...(opts.liveNamespaces && {liveNamespaces: opts.liveNamespaces}),
      }),
    },
    sections: [{slot: 'mcp', title: 'Script mode', body: SCRIPT_MODE_BODY}],
  };
}
