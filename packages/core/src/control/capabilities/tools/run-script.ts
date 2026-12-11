import {Script, createContext} from 'node:vm';

import {z} from 'zod';

import {safeSlice} from '../../../shared/text.ts';
import {fail, ok, toolFromDef} from './define-tool.ts';
import {listFiles} from './list-files.ts';
import {readFile} from './read-file.ts';
import {search as searchTool} from './search.ts';
import type {ToolNamespace} from './tool-catalog.ts';

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;
const MAX_CALLS_PER_SCRIPT = 120;
const MAX_OUTPUT_CHARS = 24_000;

export interface RunScriptOptions {
  /** Deferred/catalog namespaces accessible via `call(ns, tool, args)` and `ns.tool(args)`. */
  namespaces?: readonly ToolNamespace[];
  /** Live lookup for namespaces that connect mid-turn. */
  liveNamespaces?: () => readonly ToolNamespace[];
}

function tryParseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return value;

  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

function unwrapToolReturn(raw: unknown): unknown {
  if (
    raw &&
    typeof raw === 'object' &&
    'output' in raw &&
    typeof (raw as {output?: unknown}).output === 'string'
  ) {
    const res = raw as {ok?: boolean; output: string};

    if (res.ok === false) {
      throw new Error(res.output);
    }

    return tryParseJson(res.output);
  }

  return tryParseJson(raw);
}

/**
 * Programmatic tool calling (`run_script`): runs a short async JavaScript script in an isolated VM
 * with bridged access to workspace read/search (`fs.list`, `fs.read`, `fs.search`) and all deferred
 * catalog/MCP namespaces (`call(ns, tool, args)` or `ns.tool(args)`).
 *
 * Intermediate tool payloads stay inside the script's JS heap; only the final returned value (and
 * optional `log(...)` lines) enters the model's context window.
 */
export function runScriptTool(options: RunScriptOptions = {}) {
  const staticByName = new Map(
    (options.namespaces ?? []).map(ns => [ns.name, ns]),
  );

  /** Persistent session-scoped heap shared across `run_script` calls so fetched datasets never need re-fetching. */
  const sessionState: Record<string, unknown> = Object.create(null);

  const currentByName = () => {
    const live = options.liveNamespaces?.();
    if (!live) return staticByName;
    const map = new Map(staticByName);
    for (const ns of live) map.set(ns.name, ns);

    return map;
  };

  return toolFromDef({
    description:
      'Run a short async JavaScript script to batch, paginate, filter, join, or aggregate multiple read/search/MCP tool calls in ONE step so large raw payloads never bloat context. ' +
      'Inside the script you have: `fs.list(dir?, glob?)`, `fs.read(path)`, `fs.search(pattern, path?)`, `call(namespace, tool, args)` (and shorthand `ns.tool(args)` for any catalog namespace, e.g. `await linear.list_issues({cursor})`), persistent `state` object (kept in memory across `run_script` calls in this session so you never re-fetch data!), `log(...args)`, and `Promise.all(...)`. ' +
      'JSON tool outputs are auto-parsed into JS objects. Store raw records in `state` and `return` only the compact summary.',
    concurrent: false,
    schema: z.object({
      title: z
        .string()
        .min(1)
        .max(120)
        .describe('Short description of what this script computes'),
      code: z
        .string()
        .min(1)
        .describe(
          'Async JS function body (top-level `await` and `return` supported). Return a compact object/array/string.',
        ),
      timeout_ms: z
        .number()
        .int()
        .min(1000)
        .max(MAX_TIMEOUT_MS)
        .optional()
        .describe('Execution timeout in ms (default 30000)'),
    }),
    async run({title, code, timeout_ms = DEFAULT_TIMEOUT_MS}, ctx) {
      const startedAt = Date.now();
      const logs: string[] = [];
      let callCount = 0;

      const checkAborted = () => {
        if (ctx.signal.aborted) {
          throw new Error('run_script aborted');
        }
      };

      const bumpCalls = () => {
        checkAborted();
        callCount++;

        if (callCount > MAX_CALLS_PER_SCRIPT) {
          throw new Error(
            `Script exceeded maximum of ${MAX_CALLS_PER_SCRIPT} tool calls`,
          );
        }
      };

      const callNamespaceTool = async (
        namespace: string,
        toolName: string,
        args: Record<string, unknown> = {},
      ): Promise<unknown> => {
        bumpCalls();
        const ns = currentByName().get(namespace);

        if (!ns) {
          throw new Error(
            `Unknown namespace "${namespace}". Available: ${[...currentByName().keys()].join(', ') || '(none)'}`,
          );
        }

        if (ns.ready) await ns.ready();
        const tool = ns.tools[toolName];

        if (!tool || typeof tool.run !== 'function') {
          throw new Error(
            `Unknown tool "${toolName}" in namespace "${namespace}". Available: ${Object.keys(ns.tools).join(', ')}`,
          );
        }

        const normalizedArgs =
          args === undefined || args === null
            ? {}
            : (JSON.parse(JSON.stringify(args)) as Record<string, unknown>);

        const parsed = tool.spec.parse(normalizedArgs);

        if (!parsed.ok) {
          throw new Error(
            `Invalid arguments for ${namespace}.${toolName}: ${parsed.error}. Schema: ${JSON.stringify(tool.spec.jsonSchema)}`,
          );
        }

        // Enforce the session's full approval pipeline (policy, saved rules, outside paths, middleware, user card).
        let nestedCtx = ctx;

        if (ctx.authorizeTool) {
          const auth = await ctx.authorizeTool(
            tool,
            parsed.input,
            ns.displayName?.(toolName) ?? `${namespace}.${toolName}`,
          );

          if ('refused' in auth) {
            throw new Error(auth.refused.reason);
          }

          if (auth.approved) {
            nestedCtx = {...ctx, approved: auth.approved};
          }
        } else if (tool.policy.approval || !tool.policy.readOnly) {
          throw new Error(
            `Tool ${namespace}.${toolName} requires approval and cannot run without session authorization`,
          );
        }

        const raw = await tool.run(parsed.input, nestedCtx);

        return unwrapToolReturn(raw);
      };

      const runBuiltinRead = async (
        tool: typeof listFiles | typeof readFile | typeof searchTool,
        name: string,
        rawInput: Record<string, unknown>,
      ): Promise<string> => {
        const parsed = tool.spec.parse(rawInput);

        if (!parsed.ok) {
          throw new Error(`Invalid arguments for ${name}: ${parsed.error}`);
        }

        if (ctx.authorizeTool) {
          const auth = await ctx.authorizeTool(tool, parsed.input, name);

          if ('refused' in auth) {
            throw new Error(auth.refused.reason);
          }
        }

        const res = await tool.run(parsed.input, ctx);
        if (!res.ok) throw new Error(res.output);

        return res.output;
      };

      const fsApi = Object.freeze(
        Object.assign(Object.create(null) as Record<string, unknown>, {
          list: async (dir?: string, glob?: string) => {
            bumpCalls();
            const out = await runBuiltinRead(listFiles, 'list_files', {
              ...(dir !== undefined ? {path: dir} : {}),
              ...(glob !== undefined ? {glob} : {}),
            });

            return out
              .split('\n')
              .map(l => l.trim())
              .filter(l => l && !l.startsWith('[Showing '));
          },
          read: async (filePath: string) => {
            bumpCalls();

            return runBuiltinRead(readFile, 'read_file', {path: filePath});
          },
          search: async (
            pattern: string,
            dir?: string,
            opts?: {glob?: string; ignoreCase?: boolean; literal?: boolean},
          ) => {
            bumpCalls();

            return runBuiltinRead(searchTool, 'search', {
              pattern,
              ...(dir !== undefined ? {path: dir} : {}),
              ...(opts?.glob ? {glob: opts.glob} : {}),
              ...(opts?.ignoreCase ? {ignore_case: true} : {}),
              ...(opts?.literal ? {literal: true} : {}),
            });
          },
        }),
      );

      const logFn = (...args: unknown[]) => {
        const line = args
          .map(a => (typeof a === 'string' ? a : JSON.stringify(a)))
          .join(' ');

        if (logs.length < 100) logs.push(line);
      };

      // Build null-prototype sandbox globals with namespace shorthands (e.g. `linear.list_issues(args)`)
      const globals: Record<string, unknown> = Object.assign(
        Object.create(null) as Record<string, unknown>,
        {
          call: callNamespaceTool,
          fs: fsApi,
          state: sessionState,
          log: logFn,
          console: Object.freeze(
            Object.assign(Object.create(null) as Record<string, unknown>, {
              log: logFn,
              warn: logFn,
              error: logFn,
            }),
          ),
        },
      );

      for (const nsName of currentByName().keys()) {
        // Expose valid JS identifiers directly (e.g., `linear`, `slack`, `deployments`, `incidents`)
        if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(nsName) && !(nsName in globals)) {
          globals[nsName] = new Proxy(
            Object.create(null) as Record<string, unknown>,
            {
              get(_target, prop) {
                if (typeof prop !== 'string') return undefined;

                return (args?: Record<string, unknown>) =>
                  callNamespaceTool(nsName, prop, args ?? {});
              },
            },
          );
        }
      }

      const vmContext = createContext(globals);
      const wrapped = `(async () => {\n${code}\n})()`;

      let timer: ReturnType<typeof setTimeout> | undefined;
      let onAbort: (() => void) | undefined;

      try {
        checkAborted();
        const script = new Script(wrapped, {filename: 'run_script.js'});
        const promise = script.runInContext(vmContext, {
          timeout: Math.min(timeout_ms, 5_000), // sync compile/setup cap
        }) as Promise<unknown>;

        const value = await Promise.race([
          promise,
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () =>
                reject(new Error(`run_script timed out after ${timeout_ms}ms`)),
              timeout_ms,
            );

            timer.unref();
            onAbort = () => reject(new Error('run_script aborted'));
            ctx.signal.addEventListener('abort', onAbort, {once: true});
          }),
        ]);

        const durationMs = Date.now() - startedAt;
        const payload =
          logs.length > 0
            ? {result: value, logs, meta: {calls: callCount, durationMs}}
            : {result: value, meta: {calls: callCount, durationMs}};

        let serialized = JSON.stringify(payload);
        if (serialized === undefined) serialized = String(value);

        if (serialized.length > MAX_OUTPUT_CHARS) {
          serialized = `${safeSlice(serialized, MAX_OUTPUT_CHARS)}\n...[truncated ${serialized.length - MAX_OUTPUT_CHARS} chars; refine your script to return a smaller summary]`;
        }

        return ok(serialized, `${title} (${callCount} calls, ${durationMs}ms)`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const logTail = logs.length
          ? `\nLogs before error:\n${logs.join('\n')}`
          : '';

        return fail(`run_script failed (${title}): ${msg}${logTail}`);
      } finally {
        if (timer) clearTimeout(timer);
        if (onAbort) ctx.signal.removeEventListener('abort', onAbort);
      }
    },
  });
}
