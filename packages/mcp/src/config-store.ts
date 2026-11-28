import {McpServerConfig} from '@n8n-loop/protocol';

import {
  type McpFile,
  parseMcpFile,
  readMcpFile,
  updateMcpFile,
} from './config.ts';

/**
 * Where the MCP servers' configs are kept. The service reads every server through it and changes them with `update`,
 * so the file everything started in and a split between the account and this computer look the same to it.
 */
export interface McpConfigStore {
  /** What the user is shown as where servers are configured. */
  readonly location: string;
  read(): McpFile;
  /** Changes `mcpServers` (by name) and saves; throws when what's saved can't be read. */
  update(change: (servers: Record<string, unknown>) => void): void;
}

/** One JSON file, `~/.n8n-loop/mcp.json`: every server, as it has always been kept. */
export class FileMcpConfig implements McpConfigStore {
  constructor(readonly location: string) {}

  read(): McpFile {
    return readMcpFile(this.location);
  }

  update(change: (servers: Record<string, unknown>) => void): void {
    updateMcpFile(this.location, change);
  }
}

/** A whole text document, such as a row of the account's documents. */
export interface McpDocument {
  read(): string | undefined;
  write(text: string): void;
}

/** A server that runs on a computer (a command) only means something there; one reached by URL works anywhere. */
export function isHostServer(config: unknown): boolean {
  const parsed = McpServerConfig.safeParse(config);

  return parsed.success
    ? Boolean(parsed.data.command)
    : !(config as {url?: unknown})?.url;
}

/**
 * Only remote (URL) servers, kept in a single document such as the account's storage. Used by cloud-only hosts that
 * have no local machine to run stdio commands on and must not share a global file on the server.
 */
export class DocumentMcpConfig implements McpConfigStore {
  constructor(
    private readonly document: McpDocument,
    readonly location = 'account',
  ) {}

  read(): McpFile {
    const file = parseMcpFile(this.location, this.document.read());
    const servers: McpFile['servers'] = {};
    for (const [name, config] of Object.entries(file.servers))
      if (!isHostServer(config)) servers[name] = config;

    return {
      file: this.location,
      servers,
      ...(file.error && {error: file.error}),
    };
  }

  update(change: (servers: Record<string, unknown>) => void): void {
    const servers = this.readServers();
    change(servers);

    for (const [name, config] of Object.entries(servers)) {
      if (isHostServer(config))
        throw new Error(
          `MCP server "${name}" runs a local command, which isn't supported on a cloud host. Use a remote URL server instead.`,
        );
    }

    this.document.write(`${JSON.stringify({mcpServers: servers}, null, 2)}\n`);
  }

  private readServers(): Record<string, unknown> {
    const text = this.document.read();
    if (text === undefined) return {};
    const data = JSON.parse(text) as {mcpServers?: Record<string, unknown>};

    return {...data.mcpServers};
  }
}

/**
 * Remote servers follow the account; servers that run a command on this computer stay in its own file. Reads join the
 * two (this computer's server wins a name both have); a change saves each server where it belongs, so a server that
 * turns from a command into a URL moves to the account and back.
 */
export class SplitMcpConfig implements McpConfigStore {
  constructor(
    private readonly account: McpDocument,
    private readonly host: McpConfigStore,
  ) {}

  get location(): string {
    return this.host.location;
  }

  read(): McpFile {
    const account = parseMcpFile(this.location, this.account.read());
    const host = this.host.read();
    const error = [account.error, host.error].filter(Boolean).join('; ');

    return {
      file: this.location,
      servers: {...account.servers, ...host.servers},
      ...(error && {error}),
    };
  }

  update(change: (servers: Record<string, unknown>) => void): void {
    const account = this.accountServers();
    let hostBefore: Record<string, unknown> = {};

    this.host.update(hostServers => {
      hostBefore = {...hostServers};
      const all: Record<string, unknown> = {...account, ...hostServers};
      change(all);

      for (const name of Object.keys(hostServers)) delete hostServers[name];
      for (const name of Object.keys(account)) delete account[name];

      for (const [name, config] of Object.entries(all))
        if (isHostServer(config)) hostServers[name] = config;
        else account[name] = config;
    });

    try {
      this.account.write(`${JSON.stringify({mcpServers: account}, null, 2)}\n`);
    } catch (error) {
      // Neither half changes without the other.
      this.host.update(hostServers => {
        for (const name of Object.keys(hostServers)) delete hostServers[name];
        Object.assign(hostServers, hostBefore);
      });

      throw error;
    }
  }

  private accountServers(): Record<string, unknown> {
    const text = this.account.read();
    if (text === undefined) return {};
    const data = JSON.parse(text) as {mcpServers?: Record<string, unknown>};

    return {...data.mcpServers};
  }
}
