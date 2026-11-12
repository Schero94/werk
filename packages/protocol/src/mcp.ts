import {z} from 'zod';

/** Where a server is configured: for every project, or for one. */
export const McpScope = z.enum(['global', 'project']);
export type McpScope = z.infer<typeof McpScope>;

export const McpServerName = z
  .string()
  .regex(
    /^[A-Za-z0-9_-]{1,40}$/,
    'Server names use letters, digits, - and _ (at most 40).',
  );

const vars = z.record(z.string(), z.string());

/**
 * One entry of `mcpServers`, in the format other MCP clients use. A server is started with `command`
 * or reached at `url`. Values may contain `${NAME}`, filled from saved secrets or the environment.
 * A project entry with only `disabled: true` turns off the global server of the same name there.
 */
export const McpServerConfig = z
  .looseObject({
    command: z.string().min(1).optional(),
    args: z.array(z.string()).optional(),
    env: vars.optional(),
    url: z.string().min(1).optional(),
    headers: vars.optional(),
    disabled: z.boolean().optional(),
  })
  .refine(
    c => !(c.command && c.url),
    'A server has either a command or a url, not both.',
  )
  .refine(
    c => c.command || c.url || c.disabled,
    'A server needs a command or a url.',
  );
export type McpServerConfig = z.infer<typeof McpServerConfig>;

/** The contents of an `mcp.json` file. Unknown top-level keys are kept when Rokura rewrites it. */
export const McpConfigFile = z.looseObject({
  mcpServers: z.record(z.string(), z.unknown()).default({}),
});

/**
 * `idle`: starts with the next message. `untrusted`: a project server waiting for the user to trust the project's config.
 * `needs-auth`: the server wants the user to sign in; `authorizing`: waiting for them to finish in the browser.
 * `starting`, `connected` and `error` describe the running connection.
 */
export const McpServerState = z.enum([
  'disabled',
  'untrusted',
  'idle',
  'starting',
  'connected',
  'needs-auth',
  'authorizing',
  'error',
]);
export type McpServerState = z.infer<typeof McpServerState>;

export const McpServerStatus = z.object({
  name: McpServerName,
  scope: McpScope,
  /** The config as written, before `${NAME}` values are filled in. */
  config: McpServerConfig,
  /** A project server that replaces the global one of the same name. */
  overridesGlobal: z.boolean(),
  /** A global server this project turned off. */
  disabledInProject: z.boolean(),
  state: McpServerState,
  /** The logo of the site behind a URL server, as a data URL, once the host has found it. */
  icon: z.string().optional(),
  /** Signed in to the server with OAuth; the tokens stay on the host. */
  signedIn: z.boolean(),
  /** While `authorizing`: the page to finish signing in, for clients that open it themselves. */
  authorizationUrl: z.string().optional(),
  error: z.string().optional(),
  /** `${NAME}` values the config needs that no saved secret or environment variable provides. */
  missingSecrets: z.array(z.string()).optional(),
  tools: z.array(
    z.object({name: z.string(), description: z.string().optional()}),
  ),
});
export type McpServerStatus = z.infer<typeof McpServerStatus>;

/** Everything a client shows about MCP for one project, or for no project (global settings). */
export const McpView = z.object({
  projectId: z.string().nullable(),
  servers: z.array(McpServerStatus),
  /** Names of saved secrets; their values never leave the host. */
  secrets: z.array(z.string()),
  /** The project's config files that changed since they were trusted, or were never trusted. */
  untrustedFiles: z.array(z.string()),
  /** Config files that couldn't be read, with the reason. */
  problems: z.array(z.object({file: z.string(), error: z.string()})),
  globalFile: z.string(),
  /** Where new project servers are written, or null without a project. */
  projectFile: z.string().nullable(),
  /** Whether secrets can be saved on this host; otherwise they come from environment variables. */
  canSaveSecrets: z.boolean(),
});
export type McpView = z.infer<typeof McpView>;

export const McpSecretName = z
  .string()
  .regex(
    /^[A-Za-z_][A-Za-z0-9_]{0,99}$/,
    'Secret names look like environment variables.',
  );

const target = {
  scope: McpScope,
  projectId: z.string().optional(),
  name: McpServerName,
};

/** Requests any client (desktop, mobile) sends to the host that runs the agent. */
export const McpRequest = z.discriminatedUnion('type', [
  z.object({type: z.literal('mcp.list'), projectId: z.string().optional()}),
  /** Adds the server, or replaces it if one with this name exists in the scope. */
  z.object({type: z.literal('mcp.save'), ...target, config: McpServerConfig}),
  z.object({type: z.literal('mcp.remove'), ...target}),
  /** Turns a server off (or back on) in its own scope, or turns a global server off for one project. */
  z.object({
    type: z.literal('mcp.setDisabled'),
    ...target,
    disabled: z.boolean(),
  }),
  /** Reconnects a server, e.g. after fixing its config or to retry an error. */
  z.object({type: z.literal('mcp.restart'), ...target}),
  /** Starts signing in to a server that uses OAuth; the host opens (or hands out) the sign-in page. */
  z.object({type: z.literal('mcp.signIn'), ...target}),
  z.object({type: z.literal('mcp.signOut'), ...target}),
  /** Trusts the project's config files as they are now, so their servers may start. */
  z.object({type: z.literal('mcp.trust'), projectId: z.string()}),
  /** Saves a secret for `${NAME}` values, or deletes it when `value` is null. */
  z.object({
    type: z.literal('mcp.setSecret'),
    name: McpSecretName,
    value: z.string().max(10_000).nullable(),
  }),
]);
export type McpRequest = z.infer<typeof McpRequest>;

/** A `${NAME}` value a catalog entry's config needs, and where the user gets it. */
export const McpCatalogSecret = z.object({
  name: McpSecretName,
  /** What it is, in plain words, e.g. "GitHub personal access token". */
  label: z.string().min(1).max(200),
  /** The page where the user creates or finds it. */
  help: z.url().optional(),
});
export type McpCatalogSecret = z.infer<typeof McpCatalogSecret>;

/**
 * `oauth`: a remote server the user signs in to, no secrets. `secret`: needs the values in `secrets`.
 * `none`: works as it is.
 */
export const McpCatalogAuth = z.enum(['oauth', 'secret', 'none']);
export type McpCatalogAuth = z.infer<typeof McpCatalogAuth>;

/** What the catalog says about an entry, without its config; enough for a proposal card to explain it. */
export const McpCatalogInfo = z.object({
  id: z.string().min(1).max(200),
  /** The service's name for people, e.g. "GitHub". */
  name: z.string().min(1).max(100),
  /** One line. */
  description: z.string().max(300),
  /** The vendor's docs for the server. */
  homepage: z.url().optional(),
  /** `curated`: checked by Rokura against the vendor's docs. `registry`: as published to the MCP registry, unverified. */
  source: z.enum(['curated', 'registry']),
  auth: McpCatalogAuth,
  secrets: z.array(McpCatalogSecret),
});
export type McpCatalogInfo = z.infer<typeof McpCatalogInfo>;

/** A known MCP server with the config to add it, `${NAME}` placeholders for its secrets. */
export const McpCatalogEntry = McpCatalogInfo.extend({
  /** The name it's saved under unless the user picks another. */
  server: McpServerName,
  config: McpServerConfig,
  /** The vendor's logo as a data URL, once the host has found it. */
  icon: z.string().optional(),
}).refine(
  e => mcpSecretRefs(e.config).join() === e.secrets.map(s => s.name).join(),
  'A catalog entry describes exactly the secrets its config refers to.',
);
export type McpCatalogEntry = z.infer<typeof McpCatalogEntry>;

/**
 * Looks up catalog entries: matches for `query`, the entry with `id`, or the curated list with neither.
 * `url` asks for the logo of a server added by hand, returned as `icon`.
 */
export const McpCatalogQuery = z.object({
  query: z.string().max(200).optional(),
  id: z.string().max(200).optional(),
  url: z.string().max(2000).optional(),
});
export type McpCatalogQuery = z.infer<typeof McpCatalogQuery>;

/**
 * Catalog entries, best match first. `registry` says whether the MCP registry was searched too:
 * `searching` means more results may follow (the host signals a change, as for the view).
 */
export const McpCatalog = z.object({
  entries: z.array(McpCatalogEntry),
  registry: z.enum(['off', 'searching', 'done', 'unavailable']),
  /** The logo for the queried `url`, once the host has found it. */
  icon: z.string().optional(),
});
export type McpCatalog = z.infer<typeof McpCatalog>;

/** The parts of an entry a proposal carries. */
export function mcpCatalogInfo(e: McpCatalogInfo): McpCatalogInfo {
  const {id, name, description, homepage, source, auth, secrets} = e;

  return {
    id,
    name,
    description,
    ...(homepage ? {homepage} : {}),
    source,
    auth,
    secrets,
  };
}

/** The `${NAME}` values a config refers to, in order of first use. */
export function mcpSecretRefs(config: McpServerConfig): string[] {
  const values = [
    config.command,
    ...(config.args ?? []),
    config.url,
    ...Object.values(config.env ?? {}),
    ...Object.values(config.headers ?? {}),
  ];

  const names = values.flatMap(v =>
    v ? [...v.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map(m => m[1]!) : [],
  );

  return [...new Set(names)];
}

/**
 * The tools through which the agent reaches deferred tools (every MCP server's, and some of Rokura's own): one looks
 * tools up (descriptions and input schemas), the other calls one. Deferred tools aren't offered to the model one by
 * one, so they cost a line of the tool catalog rather than their full schemas, and the tool list never changes.
 */
export const FIND_TOOLS = 'find_tools';
export const CALL_TOOL = 'call_tool';

/**
 * The display name for an MCP tool: `mcp__<server>__<tool>`, within providers' 64-character limit. A `call_tool` on
 * an MCP server shows in transcripts under this name, so clients draw it as a call to that server's tool.
 */
export function mcpToolName(server: string, tool: string): string {
  return `mcp__${server}__${tool.replace(/[^A-Za-z0-9_-]/g, '_')}`.slice(0, 64);
}

/** The server and tool behind an `mcp__<server>__<tool>` name, for display. */
export function parseMcpToolName(
  name: string,
): {server: string; tool: string} | undefined {
  const match = /^mcp__(.+?)__(.+)$/.exec(name);

  return match ? {server: match[1]!, tool: match[2]!} : undefined;
}
