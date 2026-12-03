import {
  type OAuthClientProvider,
  UnauthorizedError,
} from '@modelcontextprotocol/sdk/client/auth.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {SSEClientTransport} from '@modelcontextprotocol/sdk/client/sse.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type {Transport} from '@modelcontextprotocol/sdk/shared/transport.js';
import type {
  CallToolResult,
  Tool as McpToolInfo,
} from '@modelcontextprotocol/sdk/types.js';
import {
  decideMcp,
  fail,
  ok,
  spillLargeOutput,
  type Tool,
  type ToolResult,
  type Tools,
} from '@n8n-loop/core';
import {
  APP_TOOLS,
  type McpServerConfig,
  type McpServerState,
} from '@n8n-loop/protocol';
import {type JSONSchema7, jsonSchema} from 'ai';

const CONNECT_TIMEOUT_MS = 60_000;
const CALL_TIMEOUT_MS = 10 * 60_000;
const STDERR_TAIL = 2_000;

/** What a server is started with once `${NAME}` values are filled in. */
export interface Launch {
  config: McpServerConfig;
  /** Where a stdio server runs. */
  cwd: string;
}

export interface Connection {
  readonly server: string;
  /** Identifies the launch, so a changed config gets a new connection. */
  readonly hash: string;
  state: Extract<
    McpServerState,
    'starting' | 'connected' | 'needs-auth' | 'error'
  >;
  error?: string;
  tools: McpToolInfo[];
  /** How to use the server's tools, as the server described it when it connected. */
  instructions?: string;
  /** What the server is, from its own description or title. */
  description?: string;
  /** Settles once the connection is up or has failed. */
  readonly ready: Promise<void>;
  client?: Client;
  /** Turns the connection to `needs-auth` when a call is turned away for lack of a sign-in. */
  lostSignIn?: () => void;
}

/** Live MCP connections by key. Hosts decide the keys, so global servers can be shared by every project. */
export class McpManager {
  private readonly connections = new Map<string, Connection>();

  constructor(private readonly onChange: () => void = () => {}) {}

  get(key: string): Connection | undefined {
    return this.connections.get(key);
  }

  keys(): string[] {
    return [...this.connections.keys()];
  }

  /** The connection for `key`, started if there is none or its launch changed. */
  connect(
    key: string,
    server: string,
    launch: Launch,
    launchHash: string,
    authProvider?: OAuthClientProvider,
  ): Connection {
    const existing = this.connections.get(key);
    if (existing?.hash === launchHash) return existing;
    if (existing) void this.close(key);

    let resolveReady!: () => void;
    const conn: Connection = {
      server,
      hash: launchHash,
      state: 'starting',
      tools: [],
      ready: new Promise(resolve => {
        resolveReady = resolve;
      }),
    };

    const hasToken = Object.keys(launch.config.headers ?? {}).some(
      h => h.toLowerCase() === 'authorization',
    );

    // A server that lists its tools to anyone and only refuses the calls (Google's) wants a sign-in after all.
    if (launch.config.url && !hasToken) {
      conn.lostSignIn = () => {
        if (this.connections.get(key) !== conn) return;
        conn.state = 'needs-auth';
        void conn.client?.close().catch(() => {});
        conn.client = undefined;
        this.onChange();
      };
    }

    this.connections.set(key, conn);
    this.onChange();
    void this.start(key, conn, launch, authProvider).finally(resolveReady);

    return conn;
  }

  async close(key: string): Promise<void> {
    const conn = this.connections.get(key);
    if (!conn) return;
    this.connections.delete(key);
    this.onChange();
    await conn.client?.close().catch(() => {});
  }

  async closeAll(): Promise<void> {
    await Promise.all(this.keys().map(key => this.close(key)));
  }

  private async start(
    key: string,
    conn: Connection,
    {config, cwd}: Launch,
    authProvider?: OAuthClientProvider,
  ): Promise<void> {
    const current = () => this.connections.get(key) === conn;
    let stderr = '';

    try {
      let client: Client;

      if (config.command) {
        const transport = new StdioClientTransport({
          command: config.command,
          args: config.args,
          env: config.env,
          cwd,
          stderr: 'pipe',
        });

        transport.stderr?.on('data', (chunk: Buffer) => {
          stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL);
        });

        client = await connectClient(transport);
      } else {
        const url = new URL(config.url!);
        const opts = {
          requestInit: {headers: config.headers},
          authProvider,
          fetch: briefRefusals,
        };

        try {
          client = await connectClient(
            new StreamableHTTPClientTransport(url, opts),
          );
        } catch (err) {
          if (isUnauthorized(err)) throw err;

          // Servers from before the streamable HTTP transport only speak SSE.
          try {
            client = await connectClient(new SSEClientTransport(url, opts));
          } catch {
            throw err;
          }
        }
      }

      if (!current()) {
        await client.close().catch(() => {});

        return;
      }

      conn.client = client;
      conn.tools = await listAllTools(client);
      conn.instructions = client.getInstructions()?.trim() || undefined;
      const info = client.getServerVersion();
      conn.description =
        info?.description?.trim() || info?.title?.trim() || undefined;

      conn.state = 'connected';

      client.onclose = () => {
        if (!current() || conn.state !== 'connected') return;
        conn.state = 'error';
        conn.error = withStderr('The server stopped.', stderr);
        this.onChange();
      };
    } catch (err) {
      if (!current()) return;
      const hasToken = Object.keys(config.headers ?? {}).some(
        h => h.toLowerCase() === 'authorization',
      );

      if (isUnauthorized(err) && !hasToken) {
        // A server that wants a sign-in; with a token header set, the token is what's wrong.
        conn.state = 'needs-auth';
      } else {
        conn.state = 'error';
        conn.error = withStderr(describeError(err), stderr);
      }

      await conn.client?.close().catch(() => {});
      conn.client = undefined;
    }

    if (current()) this.onChange();
  }
}

async function connectClient(transport: Transport): Promise<Client> {
  const client = new Client({name: 'rokura', version: '0.1.0'});
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("The server didn't respond within a minute.")),
      CONNECT_TIMEOUT_MS,
    );
  });

  try {
    await Promise.race([client.connect(transport), timeout]);

    return client;
  } catch (err) {
    await client.close().catch(() => {});
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function listAllTools(client: Client): Promise<McpToolInfo[]> {
  if (!client.getServerCapabilities()?.tools) return [];
  const all: McpToolInfo[] = [];
  let cursor: string | undefined;

  do {
    const page = await client.listTools(cursor ? {cursor} : undefined);
    all.push(...page.tools);
    cursor = page.nextCursor;
  } while (cursor);

  return all;
}

const REFUSAL_BODY_MAX = 300;

/**
 * Fetches, and swaps the body of a refused request (HTTP 400 and up) for a short account of why: the SDK puts the body in
 * its error as it is, and Google's servers send their whole tool list along with a refusal, which drowns the status.
 */
export const briefRefusals: typeof fetch = async (input, init) => {
  const res = await fetch(input, init);
  if (res.status < 400) return res;
  const text = await res.text().catch(() => '');

  return new Response(describeRefusal(res, text), {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
};

/** `HTTP 403 Forbidden: <the reason>`, from the WWW-Authenticate header, a JSON error, or the start of the body. */
export function describeRefusal(
  res: Pick<Response, 'status' | 'statusText' | 'headers'>,
  body: string,
): string {
  const head = `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`;
  const challenge = res.headers.get('www-authenticate') ?? '';
  const fromHeader =
    /error_description="([^"]*)"/.exec(challenge)?.[1] ??
    /error="([^"]*)"/.exec(challenge)?.[1];

  const reason = fromHeader ?? jsonReason(body) ?? body.trim();

  return reason ? `${head}: ${reason.slice(0, REFUSAL_BODY_MAX)}` : head;
}

function jsonReason(body: string): string | undefined {
  let parsed: unknown;

  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }

  const obj = parsed as {
    error?: {message?: unknown} | string;
    result?: unknown;
  } | null;

  if (typeof obj?.error === 'string') return obj.error;
  if (typeof obj?.error?.message === 'string') return obj.error.message;
  // Google's way: a refusal carrying an ordinary answer, with no reason in it.
  if (obj?.result !== undefined)
    return 'the server refused the request without saying why';

  return undefined;
}

const isUnauthorized = (err: unknown) =>
  err instanceof UnauthorizedError ||
  (err as {code?: unknown} | null)?.code === 401;

function describeError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if ((err as NodeJS.ErrnoException)?.code === 'ENOENT')
    return `Command not found. ${message}`;
  if (/connection closed/i.test(message))
    return "The command exited without starting an MCP server. Check it's the server itself, not an installer or setup wizard.";
  if (isUnauthorized(err) || /\b401\b|unauthorized/i.test(message))
    return `${message}. The server didn't accept the credentials: check the Authorization header's token.`;

  return message;
}

function withStderr(message: string, stderr: string): string {
  const tail = stderr.trim();

  return tail ? `${message}\n${tail}` : message;
}

/** The connection's tools, by their names on the server. */
export function connectionTools(conn: Connection): Tools {
  const out: Tools = {};
  if (conn.state !== 'connected') return out;
  for (const info of conn.tools) out[info.name] ??= mcpTool(conn, info);

  return out;
}

function mcpTool(conn: Connection, info: McpToolInfo): Tool {
  const schema = {...info.inputSchema, type: 'object'} as JSONSchema7;
  const readOnly = info.annotations?.readOnlyHint === true;
  const description =
    info.description ||
    info.title ||
    `${info.name} from the ${conn.server} MCP server.`;

  return {
    spec: {
      description: readOnly ? `${description}\n(Read-only.)` : description,
      inputSchema: jsonSchema(schema),
      jsonSchema: schema,
      parse: input =>
        input && typeof input === 'object' && !Array.isArray(input)
          ? {ok: true, input}
          : {ok: false, error: 'Expected an object.'},
    },
    policy: {
      readOnly,
      async approval(input, {policy, parentPolicy}) {
        return {
          decision: decideMcp(policy, readOnly, parentPolicy),
          readOnly,
          action: {kind: 'mcp', server: conn.server, tool: info.name, input},
        };
      },
    },
    run: (input, {signal, callId}) =>
      callTool(
        conn,
        info.name,
        input as Record<string, unknown>,
        signal,
        callId,
      ),
  };
}

/**
 * Calls one of the connection's tools. Output too large to hand the model whole is saved to a file, and the model
 * gets its start and the file's path; `callId` names the file.
 */
export async function callTool(
  conn: Connection,
  tool: string,
  input: Record<string, unknown>,
  signal: AbortSignal,
  callId?: string,
): Promise<ToolResult> {
  const client = conn.client;
  if (conn.state !== 'connected' || !client)
    return fail(
      conn.state === 'needs-auth'
        ? `The ${conn.server} MCP server needs a sign-in. Call ${APP_TOOLS.mcp} (in the loop namespace) with action "sign_in" and name "${conn.server}" to give the user a Sign in card here, then retry once it connects.`
        : `The ${conn.server} MCP server isn't connected.`,
    );
  const label = `${conn.server} › ${tool}`;
  let result: CallToolResult;

  try {
    result = (await client.callTool({name: tool, arguments: input}, undefined, {
      signal,
      timeout: CALL_TIMEOUT_MS,
      resetTimeoutOnProgress: true,
    })) as CallToolResult;
  } catch (err) {
    if (!isUnauthorized(err) || !conn.lostSignIn) throw err;
    conn.lostSignIn();

    return fail(
      `The ${conn.server} MCP server turned the call away: it needs a sign-in. Call ${APP_TOOLS.mcp} (in the loop namespace) with action "sign_in" and name "${conn.server}" to give the user a Sign in card here, then retry once it connects.`,
    );
  }

  const output = await spillLargeOutput(formatResult(result), callId);

  return result.isError
    ? {ok: false, output, summary: `${label} failed`}
    : ok(output, label);
}

function formatResult(result: CallToolResult): string {
  const parts = (result.content ?? []).map(c => {
    switch (c.type) {
      case 'text':
        return c.text;
      case 'resource':
        return 'text' in c.resource
          ? c.resource.text
          : `[resource ${c.resource.uri}]`;
      case 'resource_link':
        return `[resource ${c.uri}]`;
      default:
        return `[${c.type}${'mimeType' in c ? ` ${c.mimeType}` : ''}]`;
    }
  });

  if (parts.length === 0 && result.structuredContent)
    parts.push(JSON.stringify(result.structuredContent, null, 2));

  return parts.join('\n') || '(no output)';
}
