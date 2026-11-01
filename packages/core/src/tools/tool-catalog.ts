import {CALL_TOOL, FIND_TOOLS} from '@rokura/protocol';
import {z} from 'zod';

import {
  clip,
  defineTool,
  fail,
  ok,
  type Tool,
  type ToolDisplay,
  toolFromDef,
} from './define-tool.ts';
import type {Tools} from './registry.ts';

/**
 * Tools that are loaded only when the model asks for them: the catalog in the context names them, `find_tools` gives
 * their schemas, and `call_tool` runs them. Each MCP server is one namespace; Rokura's own deferred tools are another.
 */
export interface ToolNamespace {
  name: string;
  /** What the namespace is, after its name in the catalog, e.g. "MCP server". */
  summary?: string;
  /** How to use its tools, given with the first lookup on it rather than in every request. */
  instructions?: string;
  /** By the name the model passes to `call_tool`. */
  tools: Tools;
  /** The name a call shows under in transcripts; the tool's own name by default. */
  displayName?: (tool: string) => string;
}

/** A lookup listing this many tools or fewer gives their full schemas, saving the model a second lookup. */
const FULL_UP_TO = 5;
const BRIEF_CHARS = 160;
const MAX_INSTRUCTIONS = 20_000;
/** Most tools a keyword search returns, best matches first. */
const MAX_QUERY_RESULTS = 8;

/** The system prompt's account of the catalog. Fixed, so it's the same whatever is connected. */
export const CATALOG_GUIDANCE = `Some tools aren't loaded up front: the tool catalog in the context lists them by namespace, with their names only. Look a tool up with ${FIND_TOOLS} to get its description and input schema, then call it with ${CALL_TOOL}; look up several in one call when you'll need several. When you don't know a tool's name, search with a query describing what you want to do. Each MCP server the user connected is a namespace: use its tools when a task involves its service, and when asked about a server, answer from the catalog and the MCP servers list rather than looking for MCP config files in the workspace.`;

/** The catalog as the context gives it: each namespace and its tools' names. */
export function catalogContext(namespaces: readonly ToolNamespace[]): string {
  if (namespaces.length === 0) return 'No deferred tools are available.';

  return namespaces
    .map(ns => {
      const names = Object.keys(ns.tools);

      return `- ${ns.name}${ns.summary ? ` (${ns.summary})` : ''}: ${names.length ? names.join(', ') : 'no tools'}`;
    })
    .join('\n');
}

/** `find_tools` and `call_tool` over `namespaces`. */
export function catalogTools(namespaces: readonly ToolNamespace[]): Tools {
  const byName = new Map(namespaces.map(ns => [ns.name, ns]));
  const namespaceList = () => [...byName.keys()].join(', ') || '(none)';
  /** Namespaces whose instructions the model already got from this session. */
  const instructed = new Set<string>();

  const find = defineTool({
    description: `Look up tools from the tool catalog in the context: what they do and their input schemas. Look a tool up before calling it with ${CALL_TOOL}.
- namespace and tools: each named tool's full description and input schema. Name several at once when you'll need several.
- namespace alone: every tool in it, briefly.
- query, optionally with namespace: the tools that best match the keywords, e.g. "list open issues", best first.
- pattern, optionally with namespace: tools whose name or description matches the regular expression (case-insensitive).
A lookup that lists ${FULL_UP_TO} tools or fewer gives their full schemas. The first lookup on a namespace also gives its instructions, when it has any.`,
    concurrent: true,
    schema: z.object({
      namespace: z
        .string()
        .optional()
        .describe('A namespace, as the catalog lists it'),
      tools: z
        .array(z.string())
        .optional()
        .describe('Tool names to get in full'),
      query: z
        .string()
        .optional()
        .describe(
          'Keywords for what you want to do, matched against names and descriptions',
        ),
      pattern: z
        .string()
        .optional()
        .describe(
          'Regular expression matched against tool names and descriptions',
        ),
    }),
    async run({namespace, tools, query, pattern}) {
      const scope =
        namespace === undefined
          ? [...byName.values()]
          : [byName.get(namespace)].filter(isDefined);

      if (scope.length === 0)
        return fail(
          `No namespace "${namespace}" in the catalog. Namespaces: ${namespaceList()}`,
        );

      if (
        !tools?.length &&
        !query?.trim() &&
        pattern === undefined &&
        namespace === undefined
      ) {
        return fail('Pass a namespace, tool names, a query or a pattern.');
      }

      const found: {ns: ToolNamespace; name: string; tool: Tool}[] = [];
      const notes: string[] = [];

      if (tools?.length) {
        for (const wanted of tools) {
          const hits = scope.flatMap(ns => {
            const name = findName(ns, wanted);

            return name ? [{ns, name, tool: ns.tools[name]!}] : [];
          });

          if (hits.length) found.push(...hits);
          else notes.push(missingTool(scope, wanted));
        }
      } else {
        let re: RegExp | undefined;

        if (pattern !== undefined) {
          try {
            re = new RegExp(pattern, 'i');
          } catch (err) {
            return fail(`Invalid pattern: ${(err as Error).message}`);
          }
        }

        for (const ns of scope) {
          for (const [name, tool] of Object.entries(ns.tools)) {
            if (!re || re.test(name) || re.test(tool.description))
              found.push({ns, name, tool});
          }
        }

        if (query?.trim()) {
          const ranked = rank(query, found).slice(0, MAX_QUERY_RESULTS);
          found.splice(0, found.length, ...ranked);
        }

        const asked = [
          query?.trim() && `"${query.trim()}"`,
          pattern !== undefined && `/${pattern}/`,
        ].filter(Boolean);

        if (found.length === 0)
          notes.push(
            `No tools match ${asked.join(' and ')} in ${scope.map(ns => ns.name).join(', ')}.`,
          );
      }

      const full = Boolean(tools?.length) || found.length <= FULL_UP_TO;
      const sections: string[] = [];

      for (const ns of new Set(found.map(f => f.ns))) {
        const own = found.filter(f => f.ns === ns);
        const parts = [`# ${ns.name}`];

        if (ns.instructions && !instructed.has(ns.name)) {
          instructed.add(ns.name);
          parts.push(
            `## How to use ${ns.name}\n${clip(ns.instructions, MAX_INSTRUCTIONS)}`,
          );
        }

        parts.push(
          full
            ? own.map(f => describeFull(f.name, f.tool)).join('\n\n')
            : own.map(f => describeBrief(f.name, f.tool)).join('\n'),
        );

        sections.push(parts.join('\n\n'));
      }

      if (found.length && !full)
        sections.push(
          `Get a tool's input schema with ${FIND_TOOLS}'s tools before calling it.`,
        );
      const output = [...sections, ...notes].join('\n\n');
      const what = tools?.length
        ? tools.join(', ')
        : query?.trim()
          ? `"${query.trim()}"`
          : pattern !== undefined
            ? `/${pattern}/`
            : `${namespace}'s tools`;

      return found.length ? ok(output, `Looked up ${what}`) : fail(output);
    },
  });

  /** The tool a `call_tool` input names, its arguments, and those as the tool parsed them. */
  function resolve(input: unknown):
    | {
        ok: true;
        ns: ToolNamespace;
        name: string;
        tool: Tool;
        raw: Record<string, unknown>;
        parsed: ReturnType<Tool['parse']>;
      }
    | {ok: false; error: string} {
    if (!input || typeof input !== 'object')
      return {ok: false, error: 'Expected an object.'};
    const {
      namespace,
      tool,
      arguments: rawArgs,
    } = input as Record<string, unknown>;

    if (typeof namespace !== 'string' || typeof tool !== 'string') {
      return {ok: false, error: 'Pass the namespace and tool to call.'};
    }

    const ns = byName.get(namespace);
    if (!ns)
      return {
        ok: false,
        error: `No namespace "${namespace}" in the catalog. Namespaces: ${namespaceList()}`,
      };
    const name = findName(ns, tool);
    if (!name) return {ok: false, error: missingTool([ns], tool)};
    const def = ns.tools[name]!;
    const raw = parseArgs(rawArgs);

    if (!raw) {
      return {
        ok: false,
        error: `arguments must be an object matching ${name}'s input schema.\n${schemaOf(def)}`,
      };
    }

    return {ok: true, ns, name, tool: def, raw, parsed: def.parse(raw)};
  }

  const call = defineTool({
    description: `Call a tool from the tool catalog in the context. Get its input schema with ${FIND_TOOLS} first, and pass its input as arguments.`,
    schema: z.object({
      namespace: z
        .string()
        .describe("The tool's namespace, as the catalog lists it"),
      tool: z.string().describe("The tool's name"),
      arguments: z
        .union([z.record(z.string(), z.unknown()), z.string()])
        .optional()
        .describe("The tool's input, matching its input schema"),
    }),
    display(input): ToolDisplay | undefined {
      const target = resolve(input);
      if (!target.ok) return undefined;

      return {
        tool: target.ns.displayName?.(target.name) ?? target.name,
        input: target.raw,
      };
    },
    // The tool's own approval, so the user is asked about it as if the model had called it directly.
    async approval(input, ctx) {
      const target = resolve(input);
      if (!target.ok || !target.parsed.ok || !target.tool.approval) return null; // run says what's wrong

      return target.tool.approval(target.parsed.input, ctx);
    },
    async run(input, ctx) {
      const target = resolve(input);
      if (!target.ok) return fail(target.error);

      // A wrong call comes back with the schema, so the model can fix it without another lookup.
      if (!target.parsed.ok) {
        return fail(
          `Invalid arguments for ${target.name}: ${target.parsed.error}\n${schemaOf(target.tool)}`,
        );
      }

      const result = await target.tool.run(target.parsed.input, ctx);

      // MCP tools leave checking their input to the server, which says so in its own words.
      if (
        !result.ok &&
        INPUT_ERROR.test(result.output) &&
        !result.output.includes('Input schema:')
      ) {
        return {
          ...result,
          output: `${result.output}\n${schemaOf(target.tool)}`,
        };
      }

      return result;
    },
  });

  return {[FIND_TOOLS]: toolFromDef(find), [CALL_TOOL]: toolFromDef(call)};
}

/** A tool's name in the namespace, also as transcripts write MCP tools: `mcp__<server>__<tool>`. */
function findName(ns: ToolNamespace, wanted: string): string | undefined {
  if (Object.hasOwn(ns.tools, wanted)) return wanted;
  const bare = /^mcp__.+?__(.+)$/.exec(wanted)?.[1];
  if (bare && Object.hasOwn(ns.tools, bare)) return bare;
  // Display names replace characters providers don't allow in tool names.
  const norm = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_');

  return Object.keys(ns.tools).find(n => norm(n) === norm(bare ?? wanted));
}

function missingTool(scope: readonly ToolNamespace[], wanted: string): string {
  const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const needle = squash(wanted);
  const close = scope.flatMap(ns =>
    Object.keys(ns.tools)
      .filter(
        n =>
          needle && (squash(n).includes(needle) || needle.includes(squash(n))),
      )
      .map(n => (scope.length > 1 ? `${ns.name}/${n}` : n)),
  );

  const where = scope.length === 1 ? ` in ${scope[0]!.name}` : '';

  return `No tool "${wanted}"${where}.${close.length ? ` Did you mean: ${close.slice(0, 8).join(', ')}?` : ''}`;
}

function parseArgs(raw: unknown): Record<string, unknown> | undefined {
  if (raw === undefined || raw === null) return {};
  let value = raw;

  if (typeof raw === 'string') {
    // Some models send the arguments as a JSON string.
    try {
      value = raw.trim() ? JSON.parse(raw) : {};
    } catch {
      return undefined;
    }
  }

  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Errors that are about the arguments, as servers word them. */
const INPUT_ERROR =
  /invalid (argument|param|input)|validation|required (field|property|parameter)|missing (required|argument|param)|unexpected (key|property|field)|expected .* (received|got)|-32602/i;

const schemaOf = (tool: Tool) =>
  `Input schema: ${JSON.stringify(tool.jsonSchema)}`;

function describeFull(name: string, tool: Tool): string {
  return `## ${name}\n${tool.description}\n${schemaOf(tool)}`;
}

/** Words of a name or description: split on case and punctuation, lowercased, without the commonest words. */
function words(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(w => w.length > 1 && !STOP_WORDS.has(w))
    .map(stem);
}

/** Folds plurals into the singular, so "issues" finds get_issue. Crude, but names are short. */
function stem(w: string): string {
  if (w.length <= 3) return w;
  if (w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (/(ss|x|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);

  return w;
}

const STOP_WORDS = new Set(
  'a an and are as at be by for from has have in is it its of on or that the this to with you your can use used will'.split(
    ' ',
  ),
);

/**
 * Tools ranked by how well they match `query`, with BM25 over their names and descriptions. A name counts three times,
 * since it's the best summary of what a tool does. Tools matching no word are left out.
 */
function rank<T extends {name: string; tool: Tool}>(
  query: string,
  tools: readonly T[],
): T[] {
  const terms = [...new Set(words(query))];
  if (terms.length === 0) return [];
  const docs = tools.map(t => {
    const name = words(t.name);

    return [...name, ...name, ...name, ...words(t.tool.description)];
  });

  const avg = docs.reduce((n, d) => n + d.length, 0) / Math.max(1, docs.length);
  const df = new Map(
    terms.map(term => [term, docs.filter(d => d.includes(term)).length]),
  );

  const k1 = 1.2;
  const b = 0.75;
  const scored = docs.map((doc, i) => {
    let score = 0;

    for (const term of terms) {
      const tf = doc.filter(w => w === term).length;
      if (tf === 0) continue;
      const n = df.get(term) ?? 0;
      const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
      score +=
        (idf * tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * doc.length) / avg));
    }

    return {item: tools[i]!, score};
  });

  return scored
    .filter(s => s.score > 0)
    .sort((x, y) => y.score - x.score)
    .map(s => s.item);
}

function describeBrief(name: string, tool: Tool): string {
  const text = tool.description.replace(/\s+/g, ' ').trim();
  const first = /^(.+?[.!?])(\s|$)/.exec(text)?.[1] ?? text;
  const short =
    first.length > BRIEF_CHARS
      ? `${first.slice(0, BRIEF_CHARS).trimEnd()}…`
      : first;

  return `- ${name}${short ? `: ${short}` : ''}`;
}

const isDefined = <T>(v: T | undefined): v is T => v !== undefined;
