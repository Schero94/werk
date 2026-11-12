import os from 'node:os';

import {auth} from '@modelcontextprotocol/sdk/client/auth.js';
import type {ToolNamespace, ToolProvider} from '@rokura/core';
import type {
  McpCatalog,
  McpCatalogEntry,
  McpCatalogQuery,
  McpRequest,
  McpScope,
  McpServerConfig,
  McpServerStatus,
  McpView,
} from '@rokura/protocol';
import {mcpToolName} from '@rokura/protocol';

import {CURATED, type McpCatalogOptions, McpCatalogSource} from './catalog.ts';
import {
  expandConfig,
  globalMcpFile,
  hash,
  isOverride,
  type McpFile,
  mergeServers,
  projectMcpFiles,
  type ResolvedServer,
  readMcpFile,
  updateMcpFile,
} from './config.ts';
import {IconFinder} from './icons.ts';
import {
  type Connection,
  connectionTools,
  type Launch,
  McpManager,
} from './manager.ts';
import {
  type AuthStore,
  authKey,
  FileAuthStore,
  isSignedIn,
  markNeedsSignIn,
  needsSignIn,
  OAuthCallbackServer,
  OAuthProvider,
  savedRedirect,
} from './oauth.ts';
import {
  FileTrustStore,
  noSecrets,
  type SecretStore,
  type TrustStore,
} from './trust.ts';

/** A project as MCP sees it: an id for its connections and the folders that may hold `.rokura/mcp.json`. */
export interface McpProject {
  id: string;
  dirs: readonly string[];
}

/** A server by where it's configured and its name. */
export interface McpRef {
  scope: McpScope;
  name: string;
}

export interface McpServiceOptions {
  globalFile?: string;
  trust?: TrustStore;
  secrets?: SecretStore;
  /** Start servers as soon as they're configured or trusted, so clients can show their status. Otherwise they start with a session. */
  autoStart?: boolean;
  /** A server's state changed; clients should fetch their view again. */
  onChange?: () => void;
  /** Where OAuth registrations and tokens are kept. */
  auth?: AuthStore;
  /** Look up the logo of each URL server's site, for clients that show them. */
  findIcons?: boolean;
  /** Opens a sign-in page in the user's browser. Without it, clients open `authorizationUrl` themselves. */
  openUrl?: (url: string) => void;
  /** Searched for servers the curated catalog doesn't know; without it the catalog is only the curated list. */
  registry?: McpCatalogOptions['registry'];
}

const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
const SUMMARY_CHARS = 120;

/**
 * What a server is, in a line for the tool catalog: its own description, else the first sentence of its instructions,
 * so the model can tell what a namespace is for without looking it up.
 */
function mcpSummary(conn: Connection): string {
  const instructions = conn.instructions
    ?.replace(/^#+.*$/gm, '')
    .replace(/\s+/g, ' ')
    .trim();

  const text =
    conn.description?.replace(/\s+/g, ' ').trim() ||
    (/^(.+?[.!?])(\s|$)/.exec(instructions ?? '')?.[1] ?? instructions);

  if (!text) return 'MCP server';
  const short =
    text.length > SUMMARY_CHARS
      ? `${text.slice(0, SUMMARY_CHARS).trimEnd()}…`
      : text.replace(/\.$/, '');

  return `MCP server: ${short}`;
}

interface SignIn {
  url?: string;
  pending: boolean;
  error?: string;
}

/** A server and how it would launch; without a launch, `blocked` says why it can't start. */
type Plan = {server: ResolvedServer; key: string} & (
  | {launch: Launch; launchHash: string; blocked?: undefined}
  | {
      launch?: undefined;
      blocked:
        | 'disabled'
        | 'untrusted'
        | {error: string; missingSecrets?: string[]};
    }
);

/**
 * MCP for a host that runs agents: reads and edits the global and project config files, decides
 * which servers may start, keeps their connections, and hands their tools to sessions. Every
 * client (desktop, mobile) goes through `handle` and `view`, whatever the transport.
 */
export class McpService {
  readonly globalFile: string;
  private readonly trust: TrustStore;
  private readonly secrets: SecretStore;
  private readonly manager: McpManager;
  private readonly autoStart: boolean;
  private readonly auth: AuthStore;
  private readonly openUrl?: (url: string) => void;
  private readonly onChange: () => void;
  private readonly callback = new OAuthCallbackServer();
  private readonly icons?: IconFinder;
  private readonly catalogSource: McpCatalogSource;
  /** Sign-ins in progress or that failed, by connection key. */
  private readonly signIns = new Map<string, SignIn>();

  constructor(opts: McpServiceOptions = {}) {
    this.globalFile = opts.globalFile ?? globalMcpFile();
    this.trust = opts.trust ?? new FileTrustStore();
    this.secrets = opts.secrets ?? noSecrets;
    this.autoStart = opts.autoStart ?? false;
    this.auth = opts.auth ?? new FileAuthStore();
    this.openUrl = opts.openUrl;
    this.onChange = opts.onChange ?? (() => {});
    this.manager = new McpManager(this.onChange);
    this.icons = opts.findIcons ? new IconFinder(this.onChange) : undefined;
    this.catalogSource = new McpCatalogSource({
      registry: opts.registry,
      icons: this.icons,
      onChange: this.onChange,
    });
  }

  /** Known servers to add: matches for a query or one entry by id, without waiting for the registry. */
  catalog(query: McpCatalogQuery = {}): McpCatalog {
    return this.catalogSource.list(query);
  }

  /** Catalog matches for `query`, waiting up to `timeoutMs` for the registry's. */
  searchCatalog(query: string, timeoutMs = 8_000): Promise<McpCatalog> {
    return this.catalogSource.search(query, timeoutMs);
  }

  /** A curated entry, or a registry entry an earlier search found. */
  catalogEntry(id: string): McpCatalogEntry | undefined {
    return this.catalogSource.entry(id);
  }

  view(project: McpProject | null): McpView {
    const files = this.files(project);
    const servers = this.plan(project, files).map(p => this.status(p));

    return {
      projectId: project?.id ?? null,
      servers,
      secrets: this.secrets.names(),
      untrustedFiles: this.untrusted(files.project).map(f => f.file),
      problems: [files.global, ...files.project].flatMap(f =>
        f.error ? [{file: f.file, error: f.error}] : [],
      ),
      globalFile: this.globalFile,
      projectFile: project ? (projectMcpFiles(project.dirs)[0] ?? null) : null,
      canSaveSecrets: Boolean(this.secrets.set),
    };
  }

  /** One server as `view` shows it, or undefined when there's none of that name in the scope. */
  server(ref: McpRef, project: McpProject | null): McpServerStatus | undefined {
    return this.view(project).servers.find(
      s => s.scope === ref.scope && s.name === ref.name,
    );
  }

  /** Starts the server if it may run and waits up to `timeoutMs` for it to connect or fail, then returns its status. */
  async settle(
    ref: McpRef,
    project: McpProject | null,
    timeoutMs: number,
  ): Promise<McpServerStatus | undefined> {
    if (ref.scope === 'project' && !project) return undefined;
    await this.sync(project, true);
    const conn = this.manager.get(this.key(ref.scope, ref.name, project));
    if (conn)
      await Promise.race([
        conn.ready,
        new Promise(resolve => setTimeout(resolve, timeoutMs).unref()),
      ]);

    return this.server(ref, project);
  }

  /** The `${NAME}` values of a config that no saved secret or environment variable provides. */
  missingSecrets(config: McpServerConfig): string[] {
    return expandConfig(config, n => this.secrets.get(n) ?? process.env[n])
      .missing;
  }

  /** Applies a client's request. `project` is the project named by `projectId`, resolved by the host. */
  async handle(req: McpRequest, project: McpProject | null): Promise<void> {
    switch (req.type) {
      case 'mcp.list':
        return;

      case 'mcp.save': {
        const file = this.fileFor(req.scope, req.name, project);
        this.edit(file, project, servers => {
          servers[req.name] = req.config;
        });

        await this.manager.close(this.key(req.scope, req.name, project));
        break;
      }

      case 'mcp.remove': {
        const file = this.fileFor(req.scope, req.name, project);
        this.edit(file, project, servers => {
          delete servers[req.name];
        });

        break;
      }

      case 'mcp.setDisabled': {
        if (req.scope === 'global' && project) {
          // Turns a global server off for this project only.
          const file = projectMcpFiles(project.dirs)[0]!;
          this.edit(file, project, servers => {
            if (req.disabled) servers[req.name] = {disabled: true};
            else delete servers[req.name];
          });
        } else {
          const file = this.fileFor(req.scope, req.name, project);
          this.edit(file, project, servers => {
            const entry = servers[req.name];
            if (!entry || typeof entry !== 'object')
              throw new Error(`No server named "${req.name}".`);
            if (req.disabled) (entry as {disabled?: boolean}).disabled = true;
            else delete (entry as {disabled?: boolean}).disabled;
          });
        }

        break;
      }

      case 'mcp.restart':
        await this.manager.close(this.key(req.scope, req.name, project));
        break;
      case 'mcp.signIn':
        // Finishing takes the user minutes in the browser; progress shows up in the view.
        this.signIn(req, project).catch(() => {});

        return;

      case 'mcp.signOut': {
        const url = this.planFor(req, project).launch?.config.url;
        if (url) this.auth.set(authKey(url), null);
        await this.manager.close(this.key(req.scope, req.name, project));
        break;
      }

      case 'mcp.trust': {
        if (!project) throw new Error('Project not found.');
        for (const f of this.files(project).project)
          if (f.defines) this.trust.trust(f.file, f.hash);
        break;
      }

      case 'mcp.setSecret': {
        if (!this.secrets.set)
          throw new Error(
            'This host reads secrets from environment variables.',
          );
        this.secrets.set(req.name, req.value);
        break;
      }
    }

    await this.sync(project, this.autoStart);
  }

  /** Starts the project's enabled, trusted servers and returns the ones that connected, once each has connected or failed. */
  async connections(project: McpProject): Promise<Connection[]> {
    const plans = await this.sync(project, true, true);
    const out: Connection[] = [];

    for (const p of plans) {
      const conn = this.manager.get(p.key);
      if (!conn || !p.launch) continue;
      await conn.ready;
      if (conn.state === 'connected') out.push(conn);
    }

    return out;
  }

  /**
   * Each connected server as a namespace of the tool catalog, loaded only when the model looks its tools up, plus a
   * context section naming every server and its state, so the agent can say why one isn't working instead of
   * searching the workspace for config files.
   */
  async forSession(project: McpProject): Promise<ToolProvider> {
    const conns = await this.connections(project);
    const deferred: ToolNamespace[] = conns.map(conn => ({
      name: conn.server,
      summary: mcpSummary(conn),
      instructions: conn.instructions,
      tools: connectionTools(conn),
      displayName: tool => mcpToolName(conn.server, tool),
    }));

    const lines = this.view(project).servers.flatMap(s => {
      const where =
        s.scope === 'global' ? "Rokura's settings" : "this project's settings";

      switch (s.state) {
        case 'connected':
          return [`- ${s.name}: connected; its tools are in the tool catalog`];
        case 'disabled':
          return [];
        case 'untrusted':
          return [
            `- ${s.name}: not started; the user must trust this project's .rokura/mcp.json on the project page`,
          ];
        case 'error':
          return [
            `- ${s.name}: couldn't start (${s.error?.split('\n')[0]}). The user can fix it in ${where}.`,
          ];
        case 'authorizing':
          return [
            `- ${s.name}: the user is signing in in their browser; it connects when they finish`,
          ];
        case 'needs-auth':
          return [
            s.signedIn
              ? `- ${s.name}: its sign-in expired; the user must sign in again with the Sign in button in ${where}`
              : `- ${s.name}: not connected until the user signs in with the Sign in button in ${where}`,
          ];
        case 'idle':
          return [
            `- ${s.name}: ${s.signedIn ? 'signed in; ' : ''}connects with the next message, nothing to do`,
          ];
        default:
          return [`- ${s.name}: connecting`];
      }
    });

    if (lines.length === 0) return {tools: {}, deferred};

    return {
      tools: {},
      deferred,
      sections: [
        {slot: 'mcp', title: 'MCP servers', context: lines.join('\n')},
      ],
    };
  }

  /**
   * Signs in to a server with OAuth: registers Rokura with it if needed, opens the sign-in page, waits
   * for the browser to come back to a local callback, saves the tokens and reconnects.
   */
  async signIn(
    ref: {scope: 'global' | 'project'; name: string},
    project: McpProject | null,
  ): Promise<void> {
    const plan = this.planFor(ref, project);
    const url = plan.launch?.config.url;
    if (!url) throw new Error(`"${ref.name}" isn't a server you sign in to.`);
    const state: SignIn = {pending: true};
    this.signIns.set(plan.key, state);
    this.onChange();

    try {
      const redirect = await this.callback.url();
      const provider = new OAuthProvider(
        this.auth,
        authKey(url),
        redirect,
        authorizationUrl => {
          state.url = authorizationUrl.toString();
          this.openUrl?.(state.url);
          this.onChange();
        },
      );

      if ((await auth(provider, {serverUrl: url})) === 'REDIRECT') {
        const code = await this.callback.wait(
          provider.stateValue,
          SIGN_IN_TIMEOUT_MS,
        );

        await auth(provider, {serverUrl: url, authorizationCode: code});
      }

      if (this.signIns.get(plan.key) === state) this.signIns.delete(plan.key);
    } catch (err) {
      // A newer attempt (the user starting over) owns the status now.
      if (this.signIns.get(plan.key) === state) {
        this.signIns.set(plan.key, {
          pending: false,
          error: err instanceof Error ? err.message : String(err),
        });

        this.onChange();
      }

      throw err;
    }

    await this.manager.close(plan.key);
    await this.sync(project, true);
    await this.manager.get(plan.key)?.ready;
  }

  /** Stops a project's own servers, e.g. when it's deleted; global ones keep serving other projects. */
  async closeProject(projectId: string): Promise<void> {
    const prefix = `project:${projectId}:`;
    await Promise.all(
      this.manager
        .keys()
        .flatMap(k => (k.startsWith(prefix) ? [this.manager.close(k)] : [])),
    );
  }

  close(): Promise<void> {
    this.callback.close();

    return this.manager.closeAll();
  }

  private planFor(
    ref: {scope: 'global' | 'project'; name: string},
    project: McpProject | null,
  ): Plan {
    const key = this.key(ref.scope, ref.name, project);
    const plan = this.plan(project, this.files(project)).find(
      p => p.key === key,
    );

    if (!plan) throw new Error(`No server named "${ref.name}".`);

    return plan;
  }

  /** Tokens for servers the user signed in to; others get none, so a 401 means they need a sign-in. */
  private authProviderFor(launch: Launch): OAuthProvider | undefined {
    const url = launch.config.url;
    if (!url) return undefined;
    const key = authKey(url);
    const redirect = savedRedirect(this.auth, key);

    return redirect && isSignedIn(this.auth, key)
      ? new OAuthProvider(this.auth, key, redirect)
      : undefined;
  }

  /**
   * Stops connections whose server was removed, disabled or changed. With `start`, connects the
   * servers that should run; failed ones are only retried with `retry`.
   */
  private async sync(
    project: McpProject | null,
    start: boolean,
    retry = false,
  ): Promise<Plan[]> {
    const plans = this.plan(project, this.files(project));
    const wanted = new Map(
      plans.flatMap(p => (p.launch ? [[p.key, p.launchHash] as const] : [])),
    );

    const ours = (key: string) =>
      key.startsWith('global:') ||
      (project && key.startsWith(`project:${project.id}:`));

    await Promise.all(
      this.manager
        .keys()
        .filter(k => ours(k) && this.manager.get(k)?.hash !== wanted.get(k))
        .map(k => this.manager.close(k)),
    );

    if (start) {
      for (const p of plans) {
        if (!p.launch) continue;
        if (retry && this.manager.get(p.key)?.state === 'error')
          await this.manager.close(p.key);
        this.manager.connect(
          p.key,
          p.server.name,
          p.launch,
          p.launchHash,
          this.authProviderFor(p.launch),
        );
      }
    }

    return plans;
  }

  private files(project: McpProject | null): {
    global: McpFile;
    project: McpFile[];
  } {
    return {
      global: readMcpFile(this.globalFile, 'global'),
      project: project
        ? projectMcpFiles(project.dirs).map(f => readMcpFile(f, 'project'))
        : [],
    };
  }

  private untrusted(files: readonly McpFile[]): McpFile[] {
    return files.filter(
      f => f.defines && !this.trust.isTrusted(f.file, f.hash),
    );
  }

  /** Each server, and how it would launch or why it can't. */
  private plan(
    project: McpProject | null,
    files: {global: McpFile; project: McpFile[]},
  ): Plan[] {
    const untrusted = new Set(this.untrusted(files.project).map(f => f.file));

    return mergeServers(files.global, files.project).map((server): Plan => {
      const key = this.key(server.scope, server.name, project);
      if (server.disabled) return {server, key, blocked: 'disabled'};
      if (server.scope === 'project' && untrusted.has(server.file))
        return {server, key, blocked: 'untrusted'};
      const {config, missing} = expandConfig(
        server.config,
        n => this.secrets.get(n) ?? process.env[n],
      );

      // Saved but unreadable: the keychain wouldn't decrypt it, e.g. it was saved by another build of the app.
      const unreadable = missing.filter(m => this.secrets.names().includes(m));

      if (unreadable.length > 0) {
        return {
          server,
          key,
          blocked: {
            error: `The saved ${unreadable.map(m => `\${${m}}`).join(', ')} couldn't be decrypted on this computer, perhaps because another build of Rokura saved it. Save it again.`,
            missingSecrets: unreadable,
          },
        };
      }

      if (missing.length > 0) {
        const what = this.secrets.set
          ? 'Save a secret or set an environment variable'
          : 'Set an environment variable';

        return {
          server,
          key,
          blocked: {
            error: `${what} for ${missing.map(m => `\${${m}}`).join(', ')}.`,
            missingSecrets: missing,
          },
        };
      }

      const cwd =
        server.scope === 'project' && project?.dirs[0]
          ? project.dirs[0]
          : os.homedir();

      const launch = {config, cwd};

      return {server, key, launch, launchHash: hash(launch)};
    });
  }

  private status(p: Plan): McpServerStatus {
    const {server} = p;
    const base = {
      name: server.name,
      scope: server.scope,
      config: server.config,
      overridesGlobal: server.overridesGlobal,
      disabledInProject: server.disabledInProject,
      icon: server.config.url ? this.icons?.get(server.config.url) : undefined,
      signedIn: false,
      tools: [] as McpServerStatus['tools'],
    };

    if (!p.launch) {
      return typeof p.blocked === 'string'
        ? {...base, state: p.blocked}
        : {
            ...base,
            state: 'error',
            error: p.blocked.error,
            ...(p.blocked.missingSecrets?.length
              ? {missingSecrets: p.blocked.missingSecrets}
              : {}),
          };
    }

    const url = p.launch.config.url;
    base.signedIn = url ? isSignedIn(this.auth, authKey(url)) : false;
    const signIn = this.signIns.get(p.key);
    if (signIn?.pending)
      return {...base, state: 'authorizing', authorizationUrl: signIn.url};
    const conn = this.manager.get(p.key);
    if (url && conn?.state === 'needs-auth')
      markNeedsSignIn(this.auth, authKey(url));
    if (!conn || conn.hash !== p.launchHash)
      return {
        ...base,
        // Like opencode and Codex: a server known to want a sign-in says so up front, not after it fails.
        state:
          url && !base.signedIn && wantsSignIn(this.auth, p.launch.config)
            ? 'needs-auth'
            : 'idle',
      };

    return {
      ...base,
      state: conn.state,
      error: conn.state === 'needs-auth' ? signIn?.error : conn.error,
      tools: conn.tools.map(t => ({name: t.name, description: t.description})),
    };
  }

  private key(
    scope: 'global' | 'project',
    name: string,
    project: McpProject | null,
  ): string {
    if (scope === 'global') return `global:${name}`;
    if (!project) throw new Error('Project servers need a project.');

    return `project:${project.id}:${name}`;
  }

  /** The file a server of this scope lives in: the one defining it, or where new ones go. */
  private fileFor(
    scope: 'global' | 'project',
    name: string,
    project: McpProject | null,
  ): string {
    if (scope === 'global') return this.globalFile;
    if (!project) throw new Error('Project servers need a project.');
    const files = this.files(project).project;
    const defining = files.find(f => {
      const entry = f.servers[name];

      return entry && !isOverride(entry);
    });

    return defining?.file ?? projectMcpFiles(project.dirs)[0]!;
  }

  /**
   * Edits a config file. A project file the user already trusted (or that defined nothing) stays
   * trusted after Rokura edits it; an untrusted one stays untrusted, so editing can't approve what's in it.
   */
  private edit(
    file: string,
    project: McpProject | null,
    update: (servers: Record<string, unknown>) => void,
  ): void {
    const isProjectFile = project
      ? projectMcpFiles(project.dirs).includes(file)
      : false;

    const before = isProjectFile ? readMcpFile(file, 'project') : undefined;
    const wasTrusted = before
      ? !before.defines || this.trust.isTrusted(file, before.hash)
      : true;

    updateMcpFile(file, update);
    if (isProjectFile && wasTrusted)
      this.trust.trust(file, readMcpFile(file, 'project').hash);
  }
}

/** Curated servers that sign in with OAuth, by the URL their sign-in is saved under. */
const OAUTH_SERVERS = new Set(
  CURATED.flatMap(e =>
    e.auth === 'oauth' && e.config.url ? [authKey(e.config.url)] : [],
  ),
);

/**
 * Whether a remote server will want a sign-in before it's tried: the catalog says it uses OAuth, or it
 * asked for one before. A token header means it doesn't sign in.
 */
function wantsSignIn(
  auth: AuthStore,
  config: {url?: string; headers?: Record<string, string>},
): boolean {
  if (!config.url) return false;
  const hasToken = Object.keys(config.headers ?? {}).some(
    h => h.toLowerCase() === 'authorization',
  );

  if (hasToken) return false;
  const key = authKey(config.url);

  return OAUTH_SERVERS.has(key) || needsSignIn(auth, key);
}
