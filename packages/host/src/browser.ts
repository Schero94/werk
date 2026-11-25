import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

import {
  decideMcp,
  type ExtraTools,
  fail,
  ok,
  type Tool,
  toolFromDef,
  type ToolImage,
  type ToolNamespace,
} from '@n8n-loop/core';
import {BROWSER_APP} from '@n8n-loop/protocol/host-api/bots';
import {z} from 'zod';

import type {BrowserControl, BrowserPage} from './env';

/** The namespace of the tool catalog holding the browser tools. */
const NAMESPACE = 'browser';
/**
 * How the browser's calls show on approval cards: like an MCP server's, since they act outside the workspace. It is also
 * the app a bot's access setting for the browser is kept under.
 */
const SERVER = BROWSER_APP;
/** Most page text handed to the model in one read. */
const MAX_READ = 40_000;
/**
 * When more than this fraction of lines changed between reads on the same URL, return the whole page rather than a
 * diff that is harder to read than the page itself.
 */
const DIFF_MAX_CHANGE = 0.4;

interface DiffOp {
  kind: 'same' | 'del' | 'add';
  line: string;
}

const DIFF_PREFIX: Record<DiffOp['kind'], string> = {
  add: '+ ',
  del: '- ',
  same: '  ',
};

function lcsOps(aMid: string[], bMid: string[]): DiffOp[] {
  const m = aMid.length;
  const n = bMid.length;
  const stride = n + 1;
  const dp = new Uint32Array((m + 1) * stride);

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i * stride + j] =
        aMid[i] === bMid[j]
          ? (dp[(i + 1) * stride + j + 1] ?? 0) + 1
          : Math.max(
              dp[(i + 1) * stride + j] ?? 0,
              dp[i * stride + j + 1] ?? 0,
            );
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;

  while (i < m && j < n) {
    const ai = aMid[i] ?? '';
    const bj = bMid[j] ?? '';

    if (ai === bj) {
      ops.push({kind: 'same', line: ai});
      i++;
      j++;
    } else if (
      (dp[(i + 1) * stride + j] ?? 0) >= (dp[i * stride + j + 1] ?? 0)
    ) {
      ops.push({kind: 'del', line: ai});
      i++;
    } else {
      ops.push({kind: 'add', line: bj});
      j++;
    }
  }

  while (i < m) ops.push({kind: 'del', line: aMid[i++] ?? ''});
  while (j < n) ops.push({kind: 'add', line: bMid[j++] ?? ''});

  return ops;
}

function renderHunks(ops: DiffOp[]): string {
  const keep = new Uint8Array(ops.length);

  for (let k = 0; k < ops.length; k++) {
    if (ops[k]?.kind !== 'same') {
      keep[k] = 1;
      if (k > 0) keep[k - 1] = 1;
      if (k + 1 < ops.length) keep[k + 1] = 1;
    }
  }

  const out: string[] = [];
  let skipping = false;

  for (let k = 0; k < ops.length; k++) {
    if (!keep[k]) {
      if (!skipping && out.length > 0) out.push('…');
      skipping = true;
      continue;
    }

    skipping = false;
    const op = ops[k];
    if (op) out.push(`${DIFF_PREFIX[op.kind]}${op.line}`);
  }

  return out.join('\n');
}

/**
 * Computes a compact line diff between two page reads, or returns `null` when a full read is clearer (too much changed).
 * Keeps one line of context around each change so the model can locate new or updated refs.
 */
export function diffPageText(before: string, after: string): string | null {
  if (before === after) return '';
  const a = before.split('\n');
  const b = after.split('\n');

  // Trim common prefix and suffix first to keep LCS fast on long pages.
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (
    suf < a.length - pre &&
    suf < b.length - pre &&
    a[a.length - 1 - suf] === b[b.length - 1 - suf]
  )
    suf++;

  const aMid = a.slice(pre, a.length - suf);
  const bMid = b.slice(pre, b.length - suf);

  // Bail out to full read if the changed middle is huge (avoids O(n*m) blowup on massive rewrites).
  if (aMid.length * bMid.length > 250_000) return null;

  const midOps = lcsOps(aMid, bMid);
  let changed = 0;
  for (const op of midOps) if (op.kind !== 'same') changed++;
  const total = Math.max(a.length, b.length, 1);
  if (changed / total > DIFF_MAX_CHANGE) return null;

  const ops: DiffOp[] = [
    ...a.slice(0, pre).map(line => ({kind: 'same' as const, line})),
    ...midOps,
    ...a.slice(a.length - suf).map(line => ({kind: 'same' as const, line})),
  ];

  return renderHunks(ops);
}

const Target = z
  .string({
    error:
      'target is required: a ref number from browser_read, e.g. "12", or a CSS selector.',
  })
  .min(1)
  .max(2000)
  .describe(
    'The element: a ref number from browser_read, e.g. "12", or a CSS selector, e.g. "#search".',
  );

/**
 * Models often name the element `ref`, as browser_read numbers them, and send the number as a number: both are taken
 * as `target`.
 */
const withTarget = <S extends z.ZodType>(schema: S) =>
  z.preprocess(raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
    const {ref, ...rest} = raw as Record<string, unknown>;
    const target = rest.target ?? ref;

    if (target === undefined) return rest;

    return {
      ...rest,
      target: typeof target === 'number' ? String(target) : target,
    };
  }, schema);

const SCRIPT_REQUIRED =
  'script is required: the JavaScript to run in the page, e.g. script set to document.title, or to return [...document.links].length.';

const clip = (text: string, max: number) =>
  text.length <= max
    ? text
    : `${text.slice(0, max)}\n… (${text.length - max} more characters cut)`;

const describePage = (p: BrowserPage) =>
  `${p.title || '(untitled)'} — ${p.url}`;

const errorText = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/**
 * One browser tool. Opening, reading and looking at pages are reads, which skip the question under every policy but
 * read-only, so a bot's routine can read the web while nobody watches. Acting on a page (clicking, typing, running a
 * script) is asked about like a write, so it follows the thread's approval policy, and a bot's access to the browser.
 */
function browserTool<S extends z.ZodType>(
  name: string,
  readOnly: boolean,
  def: {
    description: string;
    schema: S;
    /** The text for the model, with images for it to look at when there are any. */
    run: (
      input: z.infer<S>,
      callId?: string,
    ) => Promise<string | {text: string; images: ToolImage[]}>;
    summary: (input: z.infer<S>) => string;
  },
): Tool {
  return toolFromDef({
    description: def.description,
    schema: def.schema,
    async approval(input, {policy, parentPolicy}) {
      return {
        decision: decideMcp(policy, readOnly, parentPolicy),
        readOnly,
        action: {kind: 'mcp', server: SERVER, tool: name, input},
      };
    },
    async run(input, ctx) {
      try {
        const out = await def.run(input, ctx.callId);

        return typeof out === 'string'
          ? ok(out, def.summary(input))
          : {...ok(out.text, def.summary(input)), images: out.images};
      } catch (err) {
        return fail(errorText(err));
      }
    },
  });
}

/** The tools that let the agent drive the browser built into the app, in a deferred catalog namespace. */
export function browserTools({
  browser,
  threadDir,
}: {
  browser: BrowserControl;
  /** Where screenshots are kept, so the user can open them later. */
  threadDir: string;
}): ExtraTools {
  let lastRead: {url: string; text: string} | null = null;

  const readPage = async (full = false): Promise<string> => {
    const {page, text} = await browser.read();
    const prev = lastRead;
    lastRead = {url: page.url, text};

    if (!full && prev && prev.url === page.url) {
      const diff = diffPageText(prev.text, text);

      if (diff === '') {
        return `${describePage(page)}\n\n(No change on the page.)`;
      }

      if (diff !== null) {
        return `${describePage(page)}\n\nChanges since last read:\n${clip(diff, MAX_READ)}`;
      }
    }

    return `${describePage(page)}\n\n${clip(text, MAX_READ)}`;
  };

  const tools: Record<string, Tool> = {
    browser_open: browserTool('browser_open', true, {
      description:
        "Open a URL in the app's built-in browser (which the user sees in a tab of this thread) and return the page text with numbered [ref] elements. Sign-ins persist between sessions. Go straight to the target URL when you know it; use browser_read instead of re-opening the same URL just to read it again.",
      schema: z.object({
        url: z
          .string()
          .min(1)
          .max(8192)
          .describe('The address, e.g. https://example.com or localhost:3000.'),
      }),
      run: async ({url}) => {
        await browser.open(url);
        lastRead = null;

        return readPage(true);
      },
      summary: ({url}) => url,
    }),
    browser_read: browserTool('browser_read', true, {
      description:
        'Read the page open in the built-in browser: its text, with interactive elements numbered as [ref] for browser_click and browser_type (plus states like checked, disabled, expanded, dropdown options, and open dialogs). Returns only changes since the last read on the same URL unless full is true.',
      schema: z.object({
        full: z
          .boolean()
          .optional()
          .describe('Return the full page text instead of only changes.'),
      }),
      run: async ({full}) => readPage(full ?? false),
      summary: () => 'Read page',
    }),
    browser_click: browserTool('browser_click', false, {
      description:
        'Click a link, button or other element in the built-in browser, then return what changed on the page (or the full new page if it navigated). Pass the element as target: its ref number, or a CSS selector. If a click reports no change, try a different element or approach instead of repeating it.',
      schema: withTarget(z.object({target: Target})),
      run: async ({target}) => {
        await browser.click(target);

        return readPage(false);
      },
      summary: ({target}) => `Click ${target}`,
    }),
    browser_type: browserTool('browser_type', false, {
      description:
        "Fill a field in the built-in browser, replacing what's in it, then return what changed on the page. Pass the field as target: its ref number, or a CSS selector. Set submit to press Enter after.",
      schema: withTarget(
        z.object({
          target: Target,
          text: z.string().max(100_000),
          submit: z.boolean().optional(),
        }),
      ),
      run: async ({target, text, submit}) => {
        await browser.type(target, text, submit ?? false);

        return readPage(false);
      },
      summary: ({target}) => `Type into ${target}`,
    }),
    browser_navigate: browserTool('browser_navigate', true, {
      description:
        'Go back, forward or reload in the built-in browser with action, or go to another address with url, then return the resulting page.',
      schema: z
        .object({
          action: z.enum(['back', 'forward', 'reload']).optional(),
          url: z
            .string()
            .min(1)
            .max(8192)
            .optional()
            .describe('An address to go to, in place of action.'),
        })
        .refine(v => (v.action === undefined) !== (v.url === undefined), {
          error:
            'Pass either action (back, forward or reload) or url (an address to open), not both and not neither.',
        }),
      run: async ({action, url}) => {
        if (url !== undefined) {
          await browser.open(url);
          lastRead = null;

          return readPage(true);
        }

        await browser.go(action ?? 'reload');
        lastRead = null;

        return readPage(true);
      },
      summary: ({action, url}) => url ?? action ?? 'reload',
    }),
    browser_eval: browserTool('browser_eval', false, {
      description:
        'Run JavaScript in the page open in the built-in browser and get its result as JSON. The script is an expression or the body of an async function that returns a value.',
      schema: z.object({
        script: z
          .string({error: SCRIPT_REQUIRED})
          .min(1, {error: SCRIPT_REQUIRED})
          .max(100_000)
          .describe(
            'The JavaScript to run, e.g. "document.title" or "return [...document.querySelectorAll(\'h2\')].map(h => h.textContent)".',
          ),
      }),
      run: async ({script}) => clip(await browser.evaluate(script), MAX_READ),
      summary: () => 'Run script',
    }),
    browser_screenshot: browserTool('browser_screenshot', true, {
      description:
        "Take a screenshot of the visible part of the built-in browser's page: you get the image to look at, and the path of the PNG it's saved to, e.g. to show the user.",
      schema: z.object({}),
      run: async (_input, callId) => {
        const png = await browser.screenshot();
        if (!png)
          throw new Error(
            "Nothing to capture: the browser isn't showing a page. Open one with browser_open first.",
          );
        const dir = join(threadDir, 'browser');
        await mkdir(dir, {recursive: true});
        const file = join(dir, `${callId ?? Date.now()}.png`);
        await writeFile(file, png);

        return {
          text: `Saved the screenshot to ${file}.`,
          images: [{data: png, mediaType: 'image/png'}],
        };
      },
      summary: () => 'Screenshot',
    }),
  };

  const namespace: ToolNamespace = {
    name: NAMESPACE,
    summary:
      "The app's built-in browser, which the user sees in a tab of this thread: open pages, read them, click, type, run scripts, take screenshots",
    tools,
  };

  return {
    tools: {},
    deferred: [namespace],
    sections: [
      {
        slot: 'app',
        title: 'Browser',
        body: `n8n Loop has a built-in browser the user sees in a tab of this thread, with persistent sign-ins. Drive it with the tools in the tool catalog's ${NAMESPACE} namespace: browser_open loads a page and returns its text with numbered [ref] elements; browser_click, browser_type (with target set to a ref number or CSS selector) and browser_navigate return what changed on the page so you don't need an extra browser_read after each step. Call browser_read with full: true if you need the whole page again, instead of re-opening the same URL. Go straight to a direct URL for lookups when you know it, and if an action reports no change, try another element or approach instead of repeating it. Use it whenever the page itself is what you need: a web app you're working on, pages to read, sites with no API, steps only an interface offers, or anything that needs the user's sign-in. For a service's data, a connected tool, signed-in command-line client or API gives exact results faster.`,
      },
    ],
  };
}
