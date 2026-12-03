import {APP_TOOLS, CALL_TOOL, FIND_TOOLS} from '@n8n-loop/protocol';

/** A namespace of deferred tools as the model is told about it: its name and its tools' names. */
export interface CatalogEntry {
  name: string;
  /** What the namespace is, after its name in the catalog, e.g. "MCP server". */
  summary?: string;
  tools: Readonly<Record<string, unknown>>;
}

/** The system prompt's account of the catalog. Fixed, so it's the same whatever is connected. */
export const CATALOG_GUIDANCE = `Some tools aren't loaded up front: the tool catalog in the context lists them by namespace, with their names only; ${FIND_TOOLS} looks them up and ${CALL_TOOL} calls them. Each MCP server the user connected is a namespace: always use its tools instead of the browser when a task involves its service. If an MCP server listed under MCP servers needs sign-in or its sign-in expired, call \`${APP_TOOLS.mcp}\` (in the \`loop\` namespace) with \`action: "sign_in"\` and its \`name\` to give the user a Sign in card instead of stopping or using the browser; once they sign in, its tools are available right away. When asked about a server, answer from the catalog and the MCP servers list rather than looking for MCP config files in the workspace.`;

/** Most tool names listed inline per namespace in `# Tool catalog`; the rest are found via `find_tools`. */
export const MAX_CATALOG_TOOLS_PER_NAMESPACE = 25;

/** The catalog as the context gives it: each namespace and its tools' names. */
export function catalogContext(namespaces: readonly CatalogEntry[]): string {
  if (namespaces.length === 0) return 'No deferred tools are available.';

  return namespaces
    .map(ns => {
      const names = Object.keys(ns.tools);
      const shown = names.slice(0, MAX_CATALOG_TOOLS_PER_NAMESPACE);
      const extra = names.length - shown.length;
      const list =
        names.length === 0
          ? 'no tools'
          : extra > 0
            ? `${shown.join(', ')}, … +${extra} more; use ${FIND_TOOLS}`
            : shown.join(', ');

      return `- ${ns.name}${ns.summary ? ` (${ns.summary})` : ''}: ${list}`;
    })
    .join('\n');
}
