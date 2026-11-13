import {CALL_TOOL, FIND_TOOLS} from '@n8n-loop/protocol';

/** A namespace of deferred tools as the model is told about it: its name and its tools' names. */
export interface CatalogEntry {
  name: string;
  /** What the namespace is, after its name in the catalog, e.g. "MCP server". */
  summary?: string;
  tools: Readonly<Record<string, unknown>>;
}

/** The system prompt's account of the catalog. Fixed, so it's the same whatever is connected. */
export const CATALOG_GUIDANCE = `Some tools aren't loaded up front: the tool catalog in the context lists them by namespace, with their names only. Look a tool up with ${FIND_TOOLS} to get its description and input schema, then call it with ${CALL_TOOL}; look up several in one call when you'll need several. When you don't know a tool's name, search with a query describing what you want to do. Each MCP server the user connected is a namespace: use its tools when a task involves its service, and when asked about a server, answer from the catalog and the MCP servers list rather than looking for MCP config files in the workspace.`;

/** The catalog as the context gives it: each namespace and its tools' names. */
export function catalogContext(namespaces: readonly CatalogEntry[]): string {
  if (namespaces.length === 0) return 'No deferred tools are available.';

  return namespaces
    .map(ns => {
      const names = Object.keys(ns.tools);

      return `- ${ns.name}${ns.summary ? ` (${ns.summary})` : ''}: ${names.length ? names.join(', ') : 'no tools'}`;
    })
    .join('\n');
}
