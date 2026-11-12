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
    "The server's name. Needed for every action but list and search_catalog (pass it to list when checking one server); add from_catalog defaults to the entry's.",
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
      "add: 'global' (the default) for every project; 'project' only when the user asks for this project only. Other actions find the server by name.",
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
- When the user is asking about one server, always pass its name (list, status) or the service (search_catalog query). If that server isn't working, the call shows the user a card instead and you get the outcome only once it's fixed or they cancel: a remote server that needs signing in gets a sign-in card that stays open, through failed attempts, until it connects; one that couldn't connect or is missing a secret gets a card that saves it again and asks for the secret. A list with no name never waits. Adding a server that already exists but isn't working does the same.
- To set up or fix a server, don't explain the problem and stop: call sign_in or status with its name so the user gets the card, and continue once you get the outcome.
- add, update, remove, enable, disable, sign_in: shown to the user as a card they can adjust, approve or decline. You get the outcome once they answer.
To set up a known service (GitHub, Linear, Notion, a browser…), search_catalog first and add with from_catalog: the id. Verified entries were checked against the vendor's docs; unverified ones come from the public MCP registry, so say so. Always prefer the vendor's official server: use a verified entry when there is one. When there isn't, don't pick a third-party registry server for a vendor's service; check whether the vendor hosts its own server (their docs, often mcp.<vendor>.com) and add that by hand. Use an unverified entry only when the vendor has no server of its own, and say who published it.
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

  /** Opens the sign-in page and waits for it to finish, fail or time out. */
  async function signInFlow(
    ref: Ref,
    name: string,
  ): Promise<{ok: boolean; output: string; summary: string}> {
    const req = {type: 'mcp.signIn' as const, ...ref, ...target, name};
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
      return {
        ok: false,
        output: `Signing in to ${name} didn't finish: ${finished.message}`,
        summary: `Signing in to ${name} failed`,
      };

    if (!finished)
      return {
        ok: true,
        output: `The sign-in page for ${name} is open in the user's browser; it connects once they finish there.`,
        summary: `Signing in to ${name}`,
      };

    const status = service.server(ref, project);

    return {
      ok: true,
      output: status ? `Signed in. ${outcome(status)}` : 'Signed in.',
      summary: `Signed in to ${name}`,
    };
  }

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
        const before = service.server(ref, project);
        // The card saves the server itself and approves once it connects (or the user can't go further there);
        // saving it again would only drop that connection.
        const savedByCard =
          before &&
          identical(before.config, req.config) &&
          ['connected', 'disabled', 'untrusted'].includes(before.state);

        if (!savedByCard) await service.handle(req, project);
        changed(req);
        const verb = savedByCard ? 'Saved' : before ? 'Updated' : 'Added';

        const status = savedByCard
          ? before
          : await service.settle(ref, project, connectTimeoutMs);

        const view = service.view(project);
        const saved = mcpSecretRefs(req.config).filter(
          n => p.missingSecrets?.includes(n) && view.secrets.includes(n),
        );

        const lines = [
          `${verb} ${req.name} ${where}: ${describeConfig(req.config)}`,
          ...note,
          savedByCard
            ? 'The user saved it from the card and stayed there, fixing secrets or signing in, until it connected.'
            : '',
          ...saved.map(
            n =>
              `The user saved ${n} on this computer; the config refers to it as \${${n}}.`,
          ),
          status ? outcome(status) : '',
        ];

        const result = {
          output: lines.filter(Boolean).join('\n'),
          summary: `${verb} ${req.name}`,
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
        // The card stays open, signing in as often as the user tries, and approves itself once the server connects.
        const current = service.server(ref, project);

        if (current?.state === 'connected') {
          changed(req);

          return ok(
            `The user connected ${req.name} from the card (signing in, or changing its settings or secrets there). ${outcome(current)}`,
            `Connected ${req.name}`,
          );
        }

        const r = await signInFlow(ref, req.name);

        return r.ok ? ok(r.output, r.summary) : fail(r.output);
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

        return null;
      default:
        return null;
    }
  }

  /**
   * A card that re-saves a server that couldn't connect, whose sign-in failed or whose secrets are missing or
   * unreadable, so the user can fix it and the agent waits until they save or cancel. Null for a server that's fine.
   */
  function repairFor(s: McpServerStatus): Proposal | null {
    // A sign-in card stays open, through failed attempts, until the server connects or the user cancels.
    if (s.config.url && (s.state === 'needs-auth' || s.state === 'authorizing'))
      return proposal({
        type: 'mcp.signIn',
        scope: s.scope,
        ...target,
        name: s.name,
      });

    if (s.state !== 'error' && service.missingSecrets(s.config).length === 0)
      return null;

    return proposal(
      {
        type: 'mcp.save',
        scope: s.scope,
        ...target,
        name: s.name,
        config: s.config,
      },
      s.config,
    );
  }

  function proposeFor(input: Input): Proposal | null {
    switch (input.action) {
      // A look at one server, by name or by what the user is setting up: a server that needs the user waits for them.
      // A plain list covers every server and never waits, or one broken server would stall every question.
      case 'search_catalog':
      case 'list':

      case 'status': {
        const term = (
          input.action === 'search_catalog' ? input.query : input.name
        )?.trim();

        if (input.action === 'status') return repairFor(find(input));
        if (!term) return null;
        const wanted = term.toLowerCase();

        for (const s of service.view(project).servers) {
          const name = s.name.toLowerCase();
          if (!name.includes(wanted) && !wanted.includes(name)) continue;
          if (input.scope && s.scope !== input.scope) continue;
          const repair = repairFor(s);
          if (repair) return repair;
        }

        return null;
      }

      case 'add': {
        const entry = input.from_catalog ? catalogEntry(input) : undefined;
        const name = input.name ?? entry?.server ?? needName(input);
        const scope: McpScope = input.scope ?? 'global';

        // Without an explicit scope, a server of that name anywhere is the one the user means.
        const existing = input.scope
          ? service.server({scope, name}, project)
          : service.view(project).servers.find(s => s.name === name);

        // Setting up a server that's already there but not working is a repair: ask the user, and wait for them.
        if (existing) {
          const repair = repairFor(existing);
          if (repair) return repair;
        }

        if (existing) {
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
        ? `Signing in didn't finish (${s.error}). Call sign_in with name ${s.name}: the user gets a card that waits until they've signed in or cancel.`
        : `It needs the user to sign in. Call sign_in with name ${s.name}: the user gets a card that waits until they've signed in or cancel.`;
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

/** Exactly the same config, whatever order its keys are in. */
function identical(a: McpServerConfig, b: McpServerConfig): boolean {
  const canon = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(canon)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v)
              .filter(([, x]) => x !== undefined)
              .sort(([k], [l]) => k.localeCompare(l))
              .map(([k, x]) => [k, canon(x)]),
          )
        : v;

  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}

function formatList(view: McpView, inProject: boolean): string {
  const lines = view.servers.map(s => {
    const detail =
      s.state === 'connected' ? `connected, ${s.tools.length} tools` : s.state;

    const error =
      (s.state === 'error' || s.state === 'needs-auth') && s.error
        ? ` (${s.error.split('\n')[0]})`
        : '';

    return `- ${s.name} (${scopeLabel(s)}): ${detail}${error} · ${describeConfig(s.config)}`;
  });

  if (lines.length > 0)
    lines.push(
      'To set up or fix one of these, call status (or sign_in) with its name: the user gets a card, and you get the outcome once it works or they cancel.',
    );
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
