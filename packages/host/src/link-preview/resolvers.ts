import type {McpService} from '@n8n-loop/mcp';
import type {
  LinkPreview,
  LinkPreviewIssue,
  LinkPreviewSource,
} from '@n8n-loop/protocol/host-api/link-preview';
import type {WorkflowStatusType} from '@n8n-loop/protocol/host-api/workflow-status';

import {asRecord, asString, parseJsonLoose} from '../mcp-results';

/** The part of the MCP service previews use, so tests can stand in for it. */
export type LinkPreviewMcp = Pick<McpService, 'server' | 'callToolRaw'>;

/** What a resolver found; the service adds the source and key. */
export type ResolverOutcome =
  | {state: 'ok'; preview: LinkPreview}
  | {state: 'needs-auth'}
  | {state: 'not-found'}
  | {state: 'error'; error?: string};

/**
 * Reads one connector's item for a preview card from its MCP server, without a model. Adding a connector is a URL
 * matcher in the protocol's `link-preview.ts` and a resolver here.
 */
export interface LinkPreviewResolver {
  /** The MCP server's name, as the catalog registers it. */
  server: string;
  fetch(
    mcp: LinkPreviewMcp,
    target: {key: string; url: string},
    signal: AbortSignal,
  ): Promise<ResolverOutcome>;
}

const NOT_FOUND = /could not find|not found|\b404\b/i;

/** Just what the card shows, so a long description doesn't come over the wire. */
const LINEAR_FIELDS = [
  'id',
  'title',
  'url',
  'status',
  'statusType',
  'priority',
  'assignee',
  'team',
  'updatedAt',
];

const LINEAR_STATUS_TYPES: Record<string, WorkflowStatusType> = {
  triage: 'backlog',
  backlog: 'backlog',
  unstarted: 'unstarted',
  started: 'started',
  completed: 'completed',
  canceled: 'canceled',
};

/** The name of a field that's a plain string, or an object with a name (older servers nest them). */
const named = (v: unknown): string | undefined =>
  asString(v) ?? asString(asRecord(v)?.name);

/** A Linear issue as `get_issue` returns it, in the card's shape; undefined when it has no title. */
export function mapLinearIssue(
  raw: unknown,
  target: {key: string; url: string},
): LinkPreviewIssue | undefined {
  const outer = asRecord(raw);
  const r = asRecord(outer?.issue) ?? outer;
  const title = asString(r?.title);
  if (!r || !title) return undefined;

  const state = asRecord(r.state) ?? asRecord(r.status);
  const statusName = named(r.status) ?? named(r.state);
  const statusType =
    LINEAR_STATUS_TYPES[
      (asString(r.statusType) ?? asString(state?.type) ?? '').toLowerCase()
    ];

  const priority = asRecord(r.priority);
  const updatedAt = Date.parse(asString(r.updatedAt) ?? '');

  return {
    kind: 'issue',
    source: 'linear',
    key: asString(r.identifier) ?? target.key,
    title,
    url: asString(r.url) ?? target.url,
    ...(statusName
      ? {status: {name: statusName, ...(statusType ? {type: statusType} : {})}}
      : {}),
    ...(named(r.assignee) ? {assignee: named(r.assignee)} : {}),
    // "No priority" (0) says nothing on a card.
    ...(priority && priority.value !== 0 && asString(priority.name)
      ? {priority: asString(priority.name)}
      : {}),
    ...(named(r.team) ? {team: named(r.team)} : {}),
    ...(Number.isFinite(updatedAt) ? {updatedAt} : {}),
  };
}

const linearResolver: LinkPreviewResolver = {
  server: 'linear',
  async fetch(mcp, target, signal) {
    const call = (args: Record<string, unknown>) =>
      mcp.callToolRaw('linear', 'get_issue', {id: target.key, ...args}, signal);

    let res = await call({fields: LINEAR_FIELDS});

    // Older servers take no field selection and reject arguments they don't know.
    if (
      !res.ok &&
      !res.needsAuth &&
      !signal.aborted &&
      /fields|argument|unrecognized|additional/i.test(res.error ?? '')
    )
      res = await call({});

    if (!res.ok) {
      if (res.needsAuth) return {state: 'needs-auth'};
      if (NOT_FOUND.test(res.error ?? res.text)) return {state: 'not-found'};

      return {state: 'error', error: res.error};
    }

    const preview = mapLinearIssue(
      parseJsonLoose(res.text, res.structuredContent),
      target,
    );

    if (preview) return {state: 'ok', preview};
    // Some servers answer a missing issue with an error in a successful result.
    if (NOT_FOUND.test(res.text)) return {state: 'not-found'};

    return {state: 'error', error: 'Linear sent an issue with no title.'};
  },
};

export const LINK_PREVIEW_RESOLVERS: Record<
  LinkPreviewSource,
  LinkPreviewResolver
> = {
  linear: linearResolver,
};
