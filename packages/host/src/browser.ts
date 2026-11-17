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
import {z} from 'zod';

import type {BrowserControl, BrowserPage} from './env';

/** The namespace of the tool catalog holding the browser tools. */
const NAMESPACE = 'browser';
/** How the browser's calls show on approval cards: like an MCP server's, since they act outside the workspace. */
const SERVER = 'browser';
/** Most page text handed to the model in one read. */
const MAX_READ = 40_000;

const Target = z
  .string()
  .min(1)
  .max(2000)
  .describe(
    'A ref number from browser_read, e.g. "12", or a CSS selector, e.g. "#search".',
  );

const clip = (text: string, max: number) =>
  text.length <= max
    ? text
    : `${text.slice(0, max)}\n… (${text.length - max} more characters cut)`;

const describePage = (p: BrowserPage) =>
  `${p.title || '(untitled)'} — ${p.url}`;

const errorText = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/**
 * One browser tool. Reads skip the question under every policy but read-only; anything that loads a page or acts on it
 * is asked about like a write, so the browser follows the thread's approval policy.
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
  const after = (p: BrowserPage) =>
    `Now on: ${describePage(p)}\nCall browser_read to see the page.`;

  const tools: Record<string, Tool> = {
    browser_open: browserTool('browser_open', false, {
      description:
        "Open a URL in the app's built-in browser, which the user sees in a tab of this thread. Sign-ins persist between sessions, so pages the user is logged into open logged in.",
      schema: z.object({
        url: z
          .string()
          .min(1)
          .max(8192)
          .describe('The address, e.g. https://example.com or localhost:3000.'),
      }),
      run: async ({url}) => after(await browser.open(url)),
      summary: ({url}) => url,
    }),
    browser_read: browserTool('browser_read', true, {
      description:
        'Read the page open in the built-in browser: its text, with links, buttons and fields numbered as [ref] for browser_click and browser_type. Refs change when the page does, so read again after acting.',
      schema: z.object({}),
      run: async () => {
        const {page, text} = await browser.read();

        return `${describePage(page)}\n\n${clip(text, MAX_READ)}`;
      },
      summary: () => 'Read page',
    }),
    browser_click: browserTool('browser_click', false, {
      description:
        'Click a link, button or other element in the built-in browser.',
      schema: z.object({target: Target}),
      run: async ({target}) => after(await browser.click(target)),
      summary: ({target}) => `Click ${target}`,
    }),
    browser_type: browserTool('browser_type', false, {
      description:
        "Fill a field in the built-in browser, replacing what's in it. Set submit to press Enter after.",
      schema: z.object({
        target: Target,
        text: z.string().max(100_000),
        submit: z.boolean().optional(),
      }),
      run: async ({target, text, submit}) =>
        after(await browser.type(target, text, submit ?? false)),
      summary: ({target}) => `Type into ${target}`,
    }),
    browser_navigate: browserTool('browser_navigate', false, {
      description: 'Go back, forward or reload in the built-in browser.',
      schema: z.object({action: z.enum(['back', 'forward', 'reload'])}),
      run: async ({action}) => after(await browser.go(action)),
      summary: ({action}) => action,
    }),
    browser_eval: browserTool('browser_eval', false, {
      description:
        'Run JavaScript in the page open in the built-in browser and get its result as JSON. The script is an expression or the body of an async function that returns a value.',
      schema: z.object({script: z.string().min(1).max(100_000)}),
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
        body: `n8n Loop has a built-in browser the user sees in a tab of this thread, with persistent sign-ins. Drive it with the tools in the tool catalog's ${NAMESPACE} namespace: browser_open a page, browser_read it to get its text and numbered refs, then browser_click or browser_type by ref, reading again after each change. Use it to check a web app you're working on, or a page that needs the user's sign-in; prefer an API, MCP server or plain fetch when one gives the same answer.`,
      },
    ],
  };
}
