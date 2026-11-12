import {
  type Approved,
  appTool,
  fail,
  ok,
  type ProposalOf,
  type ToolResult,
} from '@rokura/core';
import {
  CALL_TOOL,
  FIND_TOOLS,
  type McpCatalog,
  type McpCatalogEntry,
  type McpRequest,
  type McpScope,
  McpServerConfig,
  McpServerName,
  type McpServerStatus,
  type McpView,
  mcpCatalogInfo,
  mcpSecretRefs,
} from '@rokura/protocol';
import {z} from 'zod';

import type {McpProject, McpService} from './service.ts';

export interface McpAppToolOptions {
  service: McpService;
  /** The session's project, or null when it has none. */
  project: McpProject | null;
  /** An approved request changed which servers sessions get; hosts reload their sessions' tools. */
  onChanged?: (req: McpRequest) => void;
  /** How long a saved server gets to connect before the tool reports back. */
  connectTimeoutMs?: number;
  /** How long the tool waits for the user to finish signing in before reporting back. */
  signInTimeoutMs?: number;
}

const ACTIONS = [
  'list',
  'status',
  'search_catalog',
  'add',
  'update',
  'remove',
  'enable',
  'disable',
  'sign_in',
] as const;

const vars = z.record(z.string(), z.string());

const Input = z.object({
  action: z.enum(ACTIONS),
  name: McpServerName.optional().describe(
    "The server's name. Needed for every action but list and search_catalog; add from_catalog defaults to the entry's.",
  ),
  query: z
    .string()
    .max(200)
    .optional()
    .describe(
      "search_catalog: the service or kind of server, e.g. 'github' or 'issue tracker'. Empty lists them all.",
    ),
  from_catalog: z
    .string()
    .optional()
    .describe(
      'add: the id of a search_catalog entry; its config is used, so pass no command, url, env or headers.',
    ),
  scope: z
    .enum(['project', 'global'])
    .optional()
    .describe(
      "add: 'project' (the default in a project) for this project only, 'global' for every project. Other actions find the server by name.",
    ),
  command: z
    .string()
    .optional()
    .describe(
      'add/update: the program that starts a local server, e.g. npx or uvx.',
    ),
  args: z
    .array(z.string())
    .optional()
    .describe("add/update: the command's arguments."),
  env: vars
    .optional()
    .describe(
      'add/update: environment variables for the command. Secrets as ${NAME}.',
    ),
  url: z
    .string()
    .optional()
    .describe(
      'add/update: the address of a remote server, e.g. https://mcp.example.com/mcp.',
    ),
  headers: vars
    .optional()
    .describe(
      'add/update: HTTP headers for a remote server, e.g. Authorization: Bearer ${NAME}. None for OAuth.',
    ),
});

type Input = z.infer<typeof Input>;

const DESCRIPTION = `Manages the MCP servers connected to Rokura, the app you run in, the way the user would in its settings. Use it whenever the user wants to set up, check, fix, change or remove an MCP server; never edit .rokura/mcp.json or ~/.rokura/mcp.json yourself.
- list, and status with a name: what's configured, whether it's connected and its tools. These run right away.
- search_catalog with a query: known servers and how to set them up. Runs right away.
- add, update, remove, enable, disable, sign_in: shown to the user as a card they can adjust, approve or decline. You get the outcome once they answer.
To set up a known service (GitHub, Linear, Notion, a browser…), search_catalog first and add with from_catalog: the id. Verified entries were checked against the vendor's docs; unverified ones come from the public MCP registry, so say so. Only when the catalog has nothing suitable, look up the server's own docs and add it by hand.
add takes from_catalog, or a command (with args and env) for a server that runs on this computer, or a url (with headers) for a remote one. update changes only the fields you pass.
Secrets: never ask the user to paste API keys or tokens into the chat. Write them as \${NAME} placeholders, e.g. env {"GITHUB_TOKEN": "\${GITHUB_TOKEN}"} or headers {"Authorization": "Bearer \${API_KEY}"}; the card asks the user for the value and keeps it on this computer.
Remote servers that use OAuth need no headers: the user signs in with the Sign in button on the card.`;

type Proposal = ProposalOf<'mcp'>;
interface Ref {
  scope: McpScope;
  name: string;
}

export function mcpAppTool(opts: McpAppToolOptions) {
  const {service, project} = opts;
  const connectTimeoutMs = opts.connectTimeoutMs ?? 20_000;
  const signInTimeoutMs = opts.signInTimeoutMs ?? 3 * 60_000;
  const target = project ? {projectId: project.id} : {};

  const find = (input: Input): McpServerStatus => {
    const name = needName(input);
    const servers = service.view(project).servers.filter(s => s.name === name);
    const found = servers.find(s => !input.scope || s.scope === input.scope);
    if (!found)
      throw new Error(
        `There's no MCP server named "${name}"${input.scope ? ` in ${input.scope} scope` : ''}.`,
      );

    return found;
  };

  const proposal = (
    request: McpRequest,
    config?: McpServerConfig,
    entry?: McpCatalogEntry,
  ): Proposal => {
    const missing = config ? service.missingSecrets(config) : [];

    return {
      domain: 'mcp',
      request,
      ...(missing.length > 0 ? {missingSecrets: missing} : {}),
      ...(entry ? {catalog: mcpCatalogInfo(entry)} : {}),
    };
  };

  const catalogEntry = (input: Input): McpCatalogEntry => {
    const id = input.from_catalog!;

    if (
      input.command ||
      input.url ||
      input.args ||
      input.env ||
      input.headers
    ) {
      throw new Error(
        "from_catalog uses the entry's config; add it as it is, and let the user edit it on the card.",
      );
    }

    const entry = service.catalogEntry(id);
    if (!entry)
      throw new Error(
        `There's no catalog entry "${id}". Use an id search_catalog returned.`,
      );

    return entry;
  };

  const changed = (req: McpRequest) => opts.onChanged?.(req);

  async function apply({
    proposal: p,
    edited,
  }: Approved<'mcp'>): Promise<ToolResult> {
    if (!('scope' in p.request))
      return fail(`Can't apply ${p.request.type} here.`);
    // The client may have changed the proposal; the session's project is the only one it may touch.
    const req = {...p.request, projectId: project?.id};
    if (req.scope === 'project' && !project)
      return fail('Project servers need a project.');
    const ref: Ref = {scope: req.scope, name: req.name};
    const where =
      req.scope === 'global' ? 'for all projects' : 'in this project';

    const note = edited
      ? ['The user changed your proposal before approving it.']
      : [];

    switch (req.type) {
      case 'mcp.save': {
        const existed = Boolean(service.server(ref, project));
        await service.handle(req, project);
        changed(req);
        const status = await service.settle(ref, project, connectTimeoutMs);
        const view = service.view(project);
        const saved = mcpSecretRefs(req.config).filter(
          n => p.missingSecrets?.includes(n) && view.secrets.includes(n),
        );

        const lines = [
          `${existed ? 'Updated' : 'Added'} ${req.name} ${where}: ${describeConfig(req.config)}`,
          ...note,
          ...saved.map(
            n =>
              `The user saved ${n} on this computer; the config refers to it as \${${n}}.`,
          ),
          status ? outcome(status) : '',
        ];

        const result = {
          output: lines.filter(Boolean).join('\n'),
          summary: `${existed ? 'Updated' : 'Added'} ${req.name}`,
        };

        return status?.state === 'error'
          ? {ok: false, ...result}
          : {ok: true, ...result};
      }

      case 'mcp.remove':
        await service.handle(req, project);
        changed(req);

        return ok(
          [`Removed ${req.name} ${where}.`, ...note].join('\n'),
          `Removed ${req.name}`,
        );

      case 'mcp.setDisabled': {
        await service.handle(req, project);
        changed(req);
        const status = req.disabled
          ? undefined
          : await service.settle(ref, project, connectTimeoutMs);

        const verb = req.disabled ? 'Turned off' : 'Turned on';
        const scoped =
          req.scope === 'global' && project ? 'in this project' : where;

        return ok(
          [
            `${verb} ${req.name} ${scoped}.`,
            ...note,
            status ? outcome(status) : '',
          ]
            .filter(Boolean)
            .join('\n'),
          `${verb} ${req.name}`,
        );
      }

      case 'mcp.signIn': {
        // The card may have been approved after the server connected some other way, e.g. from settings.
        const current = service.server(ref, project);
        if (current?.state === 'connected')
          return ok(
            `${req.name} is already connected. ${outcome(current)}`,
            `${req.name} already connected`,
          );
        const signIn = service.signIn(ref, project);
        signIn.then(
          () => changed(req),
          () => {},
        );

        const finished = await Promise.race([
          signIn.then(
            () => true,
            (err: Error) => err,
          ),
          new Promise<false>(resolve =>
            setTimeout(() => resolve(false), signInTimeoutMs).unref(),
          ),
        ]);

        if (finished instanceof Error)
          return fail(
            `Signing in to ${req.name} didn't finish: ${finished.message}`,
          );

        if (!finished) {
          return ok(
            `The sign-in page for ${req.name} is open in the user's browser; it connects once they finish there.`,
            `Signing in to ${req.name}`,
          );
        }

        const status = service.server(ref, project);

        return ok(
          status ? `Signed in. ${outcome(status)}` : 'Signed in.',
          `Signed in to ${req.name}`,
        );
      }

      default:
        return fail(`Can't apply ${req.type} here.`);
    }
  }

  /** Why `input` wouldn't change anything for `s`, or null when it would. Such requests skip the approval card. */
  function alreadyDone(input: Input, s: McpServerStatus): string | null {
    switch (input.action) {
      case 'enable':
        return s.state === 'disabled' ? null : `${s.name} is already on.`;
      case 'disable':
        return s.state === 'disabled' ? `${s.name} is already off.` : null;
      case 'sign_in':
        if (s.state === 'connected')
          return `${s.name} is already connected; no sign-in is needed.`;
        if (s.state === 'authorizing')
          return `A sign-in to ${s.name} is already open in the user's browser.`;

        return null;
      default:
        return null;
    }
  }

  function proposeFor(input: Input): Proposal | null {
    switch (input.action) {
      case 'list':
      case 'status':
      case 'search_catalog':
        return null;

      case 'add': {
        const entry = input.from_catalog ? catalogEntry(input) : undefined;
        const name = input.name ?? entry?.server ?? needName(input);
        const scope: McpScope = input.scope ?? (project ? 'project' : 'global');

        if (service.server({scope, name}, project)) {
          throw new Error(
            `There's already an MCP server named "${name}" there; use update to change it.`,
          );
        }

        if (entry)
          return proposal(
            {type: 'mcp.save', scope, ...target, name, config: entry.config},
            entry.config,
            entry,
          );
        if (input.command && input.url)
          throw new Error('A server has either a command or a url, not both.');
        const config = parseConfig(
          input.command
            ? {command: input.command, args: input.args, env: input.env}
            : {url: input.url, headers: input.headers},
        );

        return proposal(
          {type: 'mcp.save', scope, ...target, name, config},
          config,
        );
      }

      case 'update': {
        const s = find(input);
        const base: Record<string, unknown> = {...s.config};

        if (input.command) {
          delete base.url;
          delete base.headers;
        }

        if (input.url) {
          delete base.command;
          delete base.args;
          delete base.env;
        }

        const fields = {
          command: input.command,
          args: input.args,
          env: input.env,
          url: input.url,
          headers: input.headers,
        };

        const config = parseConfig({
          ...base,
          ...Object.fromEntries(
            Object.entries(fields).filter(([, v]) => v !== undefined),
          ),
        });

        return proposal(
          {type: 'mcp.save', scope: s.scope, ...target, name: s.name, config},
          config,
        );
      }

      case 'remove': {
        const s = find(input);

        return proposal({
          type: 'mcp.remove',
          scope: s.scope,
          ...target,
          name: s.name,
        });
      }

      case 'enable':

      case 'disable': {
        const s = find(input);
        if (alreadyDone(input, s)) return null;

        return proposal({
          type: 'mcp.setDisabled',
          scope: s.scope,
          ...target,
          name: s.name,
          disabled: input.action === 'disable',
        });
      }

      case 'sign_in': {
        const s = find(input);
        if (!s.config.url)
          throw new Error(
            `"${s.name}" runs on this computer; there's nothing to sign in to.`,
          );
        if (alreadyDone(input, s)) return null;

        return proposal({
          type: 'mcp.signIn',
          scope: s.scope,
          ...target,
          name: s.name,
        });
      }
    }
  }

  return appTool({
    domain: 'mcp',
    description: DESCRIPTION,
    schema: Input,
    propose: proposeFor,
    revise(proposed, revised) {
      const before = proposed.request;
      const after = revised.request;
      if (after.type !== before.type)
        throw new Error(
          "A proposal can't change into a different kind of change.",
        );
      // Only new or edited server configs can be adjusted; other changes are approved or declined as they are.
      if (after.type !== 'mcp.save') return proposed;
      const {missingSecrets, catalog} = proposed;

      return {
        domain: 'mcp',
        request: after,
        ...(missingSecrets ? {missingSecrets} : {}),
        ...(catalog ? {catalog} : {}),
      };
    },
    async run(input, approved) {
      if (approved) return apply(approved);
      const view = service.view(project);
      if (input.action === 'list')
        return ok(formatList(view, project !== null), 'Checked MCP servers');

      if (input.action === 'search_catalog') {
        const query = input.query?.trim() ?? '';
        const catalog = await service.searchCatalog(query);

        return ok(
          formatCatalog(catalog, query, view),
          query ? `Searched MCP servers for ${query}` : 'Listed MCP servers',
        );
      }

      const s = find(input);
      const already = alreadyDone(input, s);
      if (already)
        return ok(
          `${already} Nothing to change, so the user wasn't asked.\n${formatStatus(s)}`,
          `Checked ${s.name}`,
        );

      return ok(formatStatus(s), `Checked ${s.name}`);
    },
  });
}

function needName(input: Input): string {
  if (!input.name) throw new Error(`${input.action} needs the server's name.`);

  return input.name;
}

function parseConfig(value: unknown): McpServerConfig {
  const parsed = McpServerConfig.safeParse(value);
  if (!parsed.success) throw new Error(parsed.error.issues[0]!.message);

  return parsed.data;
}

function describeConfig(c: McpServerConfig): string {
  return c.url ?? [c.command, ...(c.args ?? [])].join(' ');
}

function scopeLabel(s: McpServerStatus): string {
  if (s.scope === 'project')
    return s.overridesGlobal
      ? 'this project, replacing the global one'
      : 'this project';

  return s.disabledInProject ? 'all projects, off in this one' : 'all projects';
}

/** What a server is doing, for the model to relay. */
function outcome(s: McpServerStatus): string {
  const tools = s.tools.map(t => t.name).join(', ');

  switch (s.state) {
    case 'connected':
      return `Connected with ${s.tools.length} tool${s.tools.length === 1 ? '' : 's'}${tools ? `: ${tools}` : ''}. From the user's next message they're in the tool catalog as the ${s.name} namespace, through ${FIND_TOOLS} and ${CALL_TOOL}.`;
    case 'needs-auth':
      return s.error
        ? `Signing in didn't finish (${s.error}). Ask the user to click Sign in on the card to try again.`
        : 'It needs the user to sign in: ask them to click Sign in on the card.';
    case 'authorizing':
      return 'The user is signing in in their browser; it connects once they finish.';
    case 'error':
      return `It couldn't start: ${s.error ?? 'unknown error'}`;
    case 'untrusted':
      return "It won't start until the user trusts this project's MCP config on the project page.";
    case 'disabled':
      return "It's turned off.";
    default:
      return "It's still starting; its tools become available from a later message once it connects.";
  }
}

function formatStatus(s: McpServerStatus): string {
  const lines = [
    `${s.name} (${scopeLabel(s)}): ${s.state}`,
    `  ${describeConfig(s.config)}`,
  ];

  if (s.state !== 'connected') lines.push(`  ${outcome(s)}`);
  for (const t of s.tools)
    lines.push(
      `  - ${t.name}${t.description ? `: ${t.description.split('\n')[0]}` : ''}`,
    );

  return lines.join('\n');
}

function formatCatalog(
  catalog: McpCatalog,
  query: string,
  view: McpView,
): string {
  const lines = catalog.entries.map(e => {
    const setup =
      e.auth === 'oauth'
        ? 'the user signs in from the card'
        : e.auth === 'secret'
          ? `needs ${e.secrets.map(s => `\${${s.name}} (${s.label})`).join(', ')}; the card asks for ${e.secrets.length === 1 ? 'it' : 'them'}`
          : e.source === 'registry'
            ? 'declares no secrets'
            : 'no sign-in or secrets';

    const trust =
      e.source === 'curated' ? 'verified' : 'unverified, from the MCP registry';

    const added = view.servers.find(s => sameConfig(s.config, e.config));

    return [
      `- ${e.id}: ${e.name} — ${e.description || 'no description'}`,
      `  ${trust}; ${setup}; ${describeConfig(e.config)}${e.homepage ? `; docs: ${e.homepage}` : ''}`,
      ...(added ? [`  Already added as ${added.name} (${added.scope}).`] : []),
    ].join('\n');
  });

  if (lines.length === 0) {
    lines.push(
      `Nothing in the catalog matches "${query}". Find the server's own docs and add it with a command or url.`,
    );
  } else {
    lines.push('Add one with action add and from_catalog set to its id.');
  }

  if (catalog.registry === 'unavailable')
    lines.push(
      "The MCP registry couldn't be reached; only verified servers are listed.",
    );
  if (catalog.registry === 'searching')
    lines.push(
      "The MCP registry didn't answer in time; only verified servers are listed.",
    );

  return lines.join('\n');
}

function sameConfig(a: McpServerConfig, b: McpServerConfig): boolean {
  return a.url
    ? a.url === b.url
    : Boolean(a.command) && describeConfig(a) === describeConfig(b);
}

function formatList(view: McpView, inProject: boolean): string {
  const lines = view.servers.map(s => {
    const detail =
      s.state === 'connected' ? `connected, ${s.tools.length} tools` : s.state;

    const error =
      s.state === 'error' && s.error ? ` (${s.error.split('\n')[0]})` : '';

    return `- ${s.name} (${scopeLabel(s)}): ${detail}${error} · ${describeConfig(s.config)}`;
  });

  if (lines.length === 0)
    lines.push(
      inProject
        ? "No MCP servers in this project or Rokura's settings."
        : 'No MCP servers.',
    );
  if (view.secrets.length > 0)
    lines.push(`Saved secrets: ${view.secrets.join(', ')}`);
  if (!view.canSaveSecrets)
    lines.push('Secrets come from environment variables on this host.');
  if (view.untrustedFiles.length > 0)
    lines.push(
      `Waiting for the user to trust: ${view.untrustedFiles.join(', ')}`,
    );
  for (const p of view.problems) lines.push(`Problem in ${p.file}: ${p.error}`);

  return lines.join('\n');
}
