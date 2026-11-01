import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  McpConfigFile,
  type McpScope,
  McpServerConfig,
  McpServerName,
} from '@rokura/protocol';

/** A project's servers live in this file inside any of its folders. */
export const PROJECT_MCP_FILE = path.join('.rokura', 'mcp.json');

/** Where Rokura keeps user-wide files. `ROKURA_HOME` moves it, e.g. for tests. */
export function rokuraHome(): string {
  return process.env.ROKURA_HOME || path.join(os.homedir(), '.rokura');
}

export function globalMcpFile(): string {
  return path.join(rokuraHome(), 'mcp.json');
}

export function projectMcpFiles(dirs: readonly string[]): string[] {
  return dirs.map(dir => path.join(dir, PROJECT_MCP_FILE));
}

export interface McpFile {
  file: string;
  scope: McpScope;
  /** The valid entries, by name. */
  servers: Record<string, McpServerConfig>;
  /** Whether the file defines any entry, valid or not. */
  defines: boolean;
  /** Identifies the file's entries exactly, so trust is lost whenever they change. */
  hash: string;
  error?: string;
}

export function readMcpFile(file: string, scope: McpScope): McpFile {
  const empty: McpFile = {
    file,
    scope,
    servers: {},
    defines: false,
    hash: hash({}),
  };

  if (!existsSync(file)) return empty;
  let raw: unknown;

  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    return {...empty, error: `Not valid JSON: ${(err as Error).message}`};
  }

  const parsed = McpConfigFile.safeParse(raw);
  if (!parsed.success)
    return {...empty, error: 'Expected an object with "mcpServers".'};

  const servers: Record<string, McpServerConfig> = {};
  const problems: string[] = [];

  for (const [name, value] of Object.entries(parsed.data.mcpServers)) {
    const validName = McpServerName.safeParse(name);
    const config = McpServerConfig.safeParse(value);
    if (!validName.success)
      problems.push(`"${name}": ${validName.error.issues[0]?.message}`);
    else if (!config.success)
      problems.push(`"${name}": ${config.error.issues[0]?.message}`);
    else servers[name] = config.data;
  }

  return {
    file,
    scope,
    servers,
    defines: Object.keys(parsed.data.mcpServers).length > 0,
    hash: hash(parsed.data.mcpServers),
    error: problems.length > 0 ? problems.join('; ') : undefined,
  };
}

/** Rewrites a file's `mcpServers`, keeping everything else in it. */
export function updateMcpFile(
  file: string,
  update: (servers: Record<string, unknown>) => void,
): void {
  let data: Record<string, unknown> = {};

  if (existsSync(file)) {
    try {
      data = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw new Error(`${file} isn't valid JSON. Fix or delete it first.`);
    }

    if (!data || typeof data !== 'object' || Array.isArray(data))
      throw new Error(`${file} isn't a JSON object.`);
  }

  const servers =
    data.mcpServers && typeof data.mcpServers === 'object'
      ? (data.mcpServers as Record<string, unknown>)
      : {};

  update(servers);
  mkdirSync(path.dirname(file), {recursive: true});
  writeFileSync(
    file,
    `${JSON.stringify({...data, mcpServers: servers}, null, 2)}\n`,
  );
}

export interface ResolvedServer {
  name: string;
  scope: McpScope;
  config: McpServerConfig;
  /** The file that defines it. */
  file: string;
  overridesGlobal: boolean;
  disabled: boolean;
  disabledInProject: boolean;
}

/** An entry with neither a command nor a url only switches a global server off for the project. */
export const isOverride = (config: McpServerConfig) =>
  !config.command && !config.url;

/**
 * Global servers, then the project's: a project entry replaces the global one of the same name.
 * When several project folders define a name, the first folder's entry wins.
 */
export function mergeServers(
  global: McpFile,
  project: readonly McpFile[],
): ResolvedServer[] {
  const merged = new Map<string, ResolvedServer>();

  for (const [name, config] of Object.entries(global.servers)) {
    if (isOverride(config)) continue;
    merged.set(name, {
      name,
      scope: 'global',
      config,
      file: global.file,
      overridesGlobal: false,
      disabled: Boolean(config.disabled),
      disabledInProject: false,
    });
  }

  const seen = new Set<string>();

  for (const f of project) {
    for (const [name, config] of Object.entries(f.servers)) {
      if (seen.has(name)) continue;
      seen.add(name);
      const existing = merged.get(name);

      if (isOverride(config)) {
        if (existing && config.disabled) {
          existing.disabled = true;
          existing.disabledInProject = true;
        }

        continue;
      }

      merged.set(name, {
        name,
        scope: 'project',
        config,
        file: f.file,
        overridesGlobal: existing !== undefined,
        disabled: Boolean(config.disabled),
        disabledInProject: false,
      });
    }
  }

  return [...merged.values()];
}

const VAR = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** Fills `${NAME}` in every value of a config, or lists the names nothing provides. */
export function expandConfig(
  config: McpServerConfig,
  lookup: (name: string) => string | undefined,
): {config: McpServerConfig; missing: string[]} {
  const missing = new Set<string>();
  const fill = (s: string) =>
    s.replace(VAR, (_, name: string) => {
      const value = lookup(name);
      if (value === undefined) missing.add(name);

      return value ?? '';
    });

  const fillAll = (vars?: Record<string, string>) =>
    vars &&
    Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, fill(v)]));

  const expanded: McpServerConfig = {
    ...config,
    command: config.command && fill(config.command),
    args: config.args?.map(fill),
    env: fillAll(config.env),
    url: config.url && fill(config.url),
    headers: fillAll(config.headers),
  };

  return {config: expanded, missing: [...missing]};
}

export function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
