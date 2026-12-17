import type {McpService, RawToolResult} from '@n8n-loop/mcp';
import {
  type LinkPreview,
  type LinkPreviewIssue,
  type LinkPreviewMatch,
  type LinkPreviewSource,
  matchLinkPreview,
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
function outcome(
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

    return outcome(
      res,
      raw => mapLinearIssue(raw, target),
      'Linear sent an issue with no title.',
    );
  },
};

/** GitHub's `owner/repo#123` key, split back into the tools' arguments. */
function githubRef(
  key: string,
): {owner: string; repo: string; number: number} | undefined {
  const [, owner, repo, number] = /^([^/]+)\/([^#]+)#(\d+)$/.exec(key) ?? [];

  return owner && repo && number
    ? {owner, repo, number: Number(number)}
    : undefined;
}

/** The login of a user field, which the GitHub MCP gives as an object or a bare login. */
const login = (v: unknown): string | undefined =>
  asString(v) ?? asString(asRecord(v)?.login);

function githubCommon(
  r: Record<string, unknown>,
  title: string,
  target: PreviewTarget,
): Omit<LinkPreviewIssue, 'kind'> {
  const url = asString(r.html_url) ?? target.url;
  const assignees = Array.isArray(r.assignees)
    ? r.assignees.map(login).filter(Boolean)
    : [];

  const updatedAt = Date.parse(asString(r.updated_at) ?? '');

  return {
    source: 'github',
    // From GitHub's own link when it sends one, so the key has the repo's real spelling.
    key: matchLinkPreview(url)?.key ?? target.key,
    title,
    url,
    ...(assignees.length ? {assignee: assignees.join(', ')} : {}),
    ...(login(r.user) ? {author: login(r.user)} : {}),
    ...(Number.isFinite(updatedAt) ? {updatedAt} : {}),
  };
}

function githubIssueStatus(
  r: Record<string, unknown>,
): NonNullable<LinkPreviewIssue['status']> {
  if (asString(r.state)?.toLowerCase() === 'open')
    return {name: 'Open', type: 'unstarted'};

  switch (asString(r.state_reason)?.toLowerCase()) {
    case 'not_planned':
      return {name: 'Not planned', type: 'canceled'};
    case 'duplicate':
      return {name: 'Duplicate', type: 'canceled'};
    default:
      return {name: 'Closed', type: 'completed'};
  }
}

function githubPullStatus(
  r: Record<string, unknown>,
): NonNullable<LinkPreviewIssue['status']> {
  if (r.merged === true || asString(r.merged_at))
    return {name: 'Merged', type: 'completed'};
  if (asString(r.state)?.toLowerCase() !== 'open')
    return {name: 'Closed', type: 'canceled'};

  return r.draft === true
    ? {name: 'Draft', type: 'unstarted'}
    : {name: 'Open', type: 'started'};
}

/** A GitHub issue as `issue_read` returns it, in the card's shape; undefined when it has no title. */
export function mapGitHubIssue(
  raw: unknown,
  target: PreviewTarget,
): LinkPreviewIssue | undefined {
  const r = asRecord(raw);
  const title = asString(r?.title);
  if (!r || !title) return undefined;

  return {
    kind: 'issue',
    ...githubCommon(r, title, target),
    status: githubIssueStatus(r),
  };
}

/** A GitHub pull request as `pull_request_read` returns it, in the card's shape; undefined when it has no title. */
export function mapGitHubPull(
  raw: unknown,
  target: PreviewTarget,
): LinkPreviewIssue | undefined {
  const r = asRecord(raw);
  const title = asString(r?.title);
  if (!r || !title) return undefined;

  return {
    kind: 'pull-request',
    ...githubCommon(r, title, target),
    status: githubPullStatus(r),
    // GitHub's MCP leaves out a count that's zero.
    ...(typeof r.additions === 'number' || typeof r.deletions === 'number'
      ? {
          diff: {
            additions: typeof r.additions === 'number' ? r.additions : 0,
            deletions: typeof r.deletions === 'number' ? r.deletions : 0,
          },
        }
      : {}),
  };
}

/** `issue_read` answers for pull requests too, with a `/pull/` link, since GitHub counts them as issues. */
function isPull(raw: unknown): boolean {
  const r = asRecord(raw);

  return (
    Boolean(r?.pull_request) || /\/pull\/\d+/.test(asString(r?.html_url) ?? '')
  );
}

const githubResolver: LinkPreviewResolver = {
  server: 'github',
  async fetch(mcp, target, signal) {
    const ref = githubRef(target.key);
    if (!ref) return {state: 'not-found'};
    const {owner, repo, number} = ref;

    const readPull = async () =>
      outcome(
        await mcp.callToolRaw(
          'github',
          'pull_request_read',
          {method: 'get', owner, repo, pullNumber: number},
          signal,
        ),
        raw => mapGitHubPull(raw, target),
        'GitHub sent a pull request with no title.',
      );

    if (target.kind === 'pull-request') {
      const pull = await readPull();
      // GitHub sends a /pull/ link for an issue on to the issue, so this does too.
      if (pull.state !== 'not-found') return pull;
    }

    const res = await mcp.callToolRaw(
      'github',
      'issue_read',
      {method: 'get', owner, repo, issue_number: number},
      signal,
    );

    // An /issues/ link to a pull request: only the pull request tool says whether it's a draft or merged. If it
    // can't say, the issue's answer still fills the card.
    if (
      target.kind === 'issue' &&
      res.ok &&
      isPull(parseJsonLoose(res.text, res.structuredContent))
    ) {
      const pull = await readPull();
      if (pull.state === 'ok') return pull;
    }

    return outcome(
      res,
      raw => mapGitHubIssue(raw, target),
      'GitHub sent an issue with no title.',
    );
  },
};

export const LINK_PREVIEW_RESOLVERS: Record<
  LinkPreviewSource,
  LinkPreviewResolver
> = {
  linear: linearResolver,
  github: githubResolver,
};
