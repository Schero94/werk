import type {McpService, RawToolResult} from '@n8n-loop/mcp';
import type {
  LinkPreview,
  LinkPreviewMatch,
} from '@n8n-loop/protocol/host-api/link-preview';

import {parseJsonLoose} from '../mcp-results';

/** The part of the MCP service previews use, so tests can stand in for it. */
export type LinkPreviewMcp = Pick<McpService, 'server' | 'callToolRaw'>;

/** What a resolver found; the service adds the source and key. */
export type ResolverOutcome =
  | {state: 'ok'; preview: LinkPreview}
  | {state: 'needs-auth'}
  | {state: 'not-found'}
  | {state: 'error'; error?: string};

/**
 * Reads one connector's item for a preview card from its MCP server, without a model, and maps it to the connector's
 * preview shape. Adding a connector is a matcher and preview type in the protocol's `link-preview.ts`, a resolver file
 * beside this one, and a card in the renderer.
 */
export interface LinkPreviewResolver {
  /** The MCP server's name, as the catalog registers it. */
  server: string;
  fetch(
    mcp: LinkPreviewMcp,
    target: PreviewTarget,
    signal: AbortSignal,
  ): Promise<ResolverOutcome>;
}

/** The link being previewed: what its URL matched, and the URL itself. */
export type PreviewTarget = LinkPreviewMatch & {url: string};

/**
 * The servers' own words for a missing item: GitHub's HTTP status (`…/pulls/1: 404 Not Found`) and Linear's message.
 * Kept this narrow so a 404 in an item's number or key, or a missing tool, isn't kept as a missing item.
 */
const NOT_FOUND = /\b404 Not Found\b|Could not find referenced/i;

/** A tool's answer as an outcome: `map` reads a successful one, and `missing` is said when it can't. */
export function outcome(
  res: RawToolResult,
  map: (raw: unknown) => LinkPreview | undefined,
  missing: string,
): ResolverOutcome {
  if (!res.ok) {
    if (res.needsAuth) return {state: 'needs-auth'};
    if (NOT_FOUND.test(res.error ?? res.text)) return {state: 'not-found'};

    return {state: 'error', error: res.error};
  }

  const preview = map(parseJsonLoose(res.text, res.structuredContent));
  if (preview) return {state: 'ok', preview};
  // Some servers answer a missing item with an error in a successful result.
  if (NOT_FOUND.test(res.text)) return {state: 'not-found'};

  return {state: 'error', error: missing};
}
