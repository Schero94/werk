import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

import {type ExtraTools, fail, ok, toolFromDef} from '@n8n-loop/core';
import {SHOW_CANVAS} from '@n8n-loop/protocol/host-api/canvas';
import {
  DESKTOP_WIDTH,
  previewKey,
  previewUrl,
} from '@n8n-loop/protocol/host-api/preview';
import {z} from 'zod';

import {
  CHECK_SCRIPT,
  checkSource,
  looksLikeAppUi,
  type PageInspector,
} from './canvas-check';
import {canvasDocument, KIT_REFERENCE} from './canvas-kit';
import {
  NAMED_THEMES,
  resolveTheme,
  type ThemeChoices,
  themeCss,
} from './canvas-theme';

/** Large enough for a rich page, small enough to keep transcripts sane. */
const MAX_HTML = 200_000;

const schema = z.object({
  title: z.string().min(1).max(100).describe('Shown above the canvas.'),
  group: z
    .string()
    .max(100)
    .optional()
    .describe(
      "Names one exploration, e.g. 'auth-flow'. Pass the same group when you show a revised canvas; the chat keeps the newest and the user can flip back. Default: the title.",
    ),
  html: z
    .string()
    .min(1)
    .max(MAX_HTML)
    .describe(
      'The page body as HTML, with any <style> and <script> it needs. The design kit is added around it.',
    ),
  theme: z
    .union([
      z.string().max(40),
      z.object({
        primary: z.string().max(40),
        surface: z.string().max(40).optional(),
        ink: z.string().max(40).optional(),
        danger: z.string().max(40).optional(),
        radius: z.string().max(20).optional(),
      }),
    ])
    .optional()
    .describe(
      `Only when the user asks for a look: a named style (${Object.keys(NAMED_THEMES).join(', ')}), "project" for the project's own design system, or colours they gave or that you read from a guideline they linked (fetch it first; if they want the page to follow that guideline closely, use show_preview instead). It's saved for the project, so later canvases keep it. Default: the project's design system, else n8n.`,
    ),
});

const DESCRIPTION = `Explain code, data or architecture visually: show a page you write as HTML in the chat. Not for how an app, screen or component looks or behaves (mockups, UI ideas, design options): build those and use show_preview. Use whatever form explains it best: a flowchart, sequence or architecture diagram, a line, bar or scatter chart, current vs proposed architecture, an annotated walkthrough, a table. The app wraps it in its design kit (theme, layout classes, arrows, flowchart, chart and sequence helpers, a step player), so plain HTML looks like the app. No build step; runs sandboxed without network access.`;

/** Fixed, so it can sit in the system prompt. */
const SECTION = `${SHOW_CANVAS} is your whiteboard. Its job is to help the user understand: when a picture would teach faster than prose, draw it instead of writing paragraphs, and never draw in ASCII.
- Pick the form that fits the question, and combine them when it helps:
  - how something works step by step, or where a decision branches: a flowchart;
  - who calls whom over time (a request, a protocol, IPC): a sequence diagram;
  - how a system fits together or what depends on what: groups of nodes with arrows;
  - how numbers change or compare (latency over time, sizes, counts, shares): a line, area, bar, scatter or donut chart;
  - a change to code or architecture: current vs proposed side by side; a concept: an annotated example with a takeaway.
- Teach, don't decorate. Lead with an h1 and a p.lead that states the point in one line, show the few things that matter, label every box and arrow, and end with .finding blocks for what to take away or act on. One clear picture beats a dense one; use several sections for a bigger story.
- Be accurate. Explore first and base every box, arrow, step and number on what you read or measured, with file paths where they help. Never invent data for a chart; say where the numbers came from.
- Lay it out for a 1280px-wide window. To revise, call it again with the same group.
- Keep your reply short: what the canvas shows and the few things worth acting on. Don't repeat its contents.
- Before you draw, ask: is the picture a screen, component, layout or control of an app? Then it's not a canvas, even a quick one: build it and use show_preview.
- The canvas explains; it doesn't stand in for a UI. When the question is how something could look or feel, people judge best by trying it, so prototype it with show_preview.
- The canvas is for quick explanations inside the conversation, in the app's look. When the user asks for an HTML page or visual, something to share or open outside the chat, or names a design guideline or brand to follow, write a free-form page and show it with show_preview instead.
- In Mermaid labels, don't use double quotes or HTML; write plain words.

${KIT_REFERENCE}`;

/** The canvas tool for one thread: each call's page is saved under the thread, where show_preview's pages are served. */
export function canvasTools({
  threadId,
  threadDir,
  projectDir,
  choices,
  inspect,
}: {
  threadId: string;
  threadDir: string;
  /** The project's folder, to find its design system; absent for none. */
  projectDir?: string;
  choices?: ThemeChoices;
  /** Draws the page out of sight to check it; absent without a desktop. */
  inspect?: PageInspector;
}): ExtraTools {
  const tool = toolFromDef({
    description: DESCRIPTION,
    schema,
    async run(input, ctx) {
      if (!ctx.callId)
        return fail('This call has no id to keep the canvas under.');
      if (looksLikeAppUi(input.html))
        return fail(
          "This looks like a mockup of an app's UI (controls and layout chrome, no diagram, chart or table), which the canvas isn't for. Build it as a page in this thread's preview folder, with the project's real components where you can or plain HTML for a quick mockup, and show it with show_preview.",
        );
      const dir = join(threadDir, 'previews', previewKey(ctx.callId));
      const theme = await resolveTheme({
        choice: input.theme,
        choices,
        projectDir,
      });

      try {
        await mkdir(dir, {recursive: true});
        await writeFile(
          join(dir, 'index.html'),
          canvasDocument(input.title, input.html, themeCss(theme.tokens)),
        );
      } catch (err) {
        return fail((err as Error).message);
      }

      const issues = checkSource(input.html);
      const drawn = inspect
        ? await inspect({
            url: previewUrl(threadId, ctx.callId, 'index.html'),
            width: DESKTOP_WIDTH,
            script: CHECK_SCRIPT,
          }).catch(() => null)
        : null;

      const errors = drawn?.errors ?? [];
      issues.push(...(drawn?.issues ?? []));

      const lines = [
        `Showing the canvas in the chat, styled with ${theme.source}.`,
      ];

      if (errors.length)
        lines.push(
          `Script errors, so parts may be missing:\n${errors.map(e => `- ${e}`).join('\n')}`,
        );
      if (issues.length)
        lines.push(
          `Problems the user will see:\n${issues.map(e => `- ${e}`).join('\n')}`,
        );
      if (errors.length || issues.length)
        lines.push('Fix them and show it again with the same group.');
      else if (!drawn)
        lines.push(
          "It couldn't be drawn here to check, so ask the user if it looks right.",
        );
      else lines.push('It was drawn and checked: no problems found.');

      return ok(lines.join('\n\n'), input.title);
    },
  });

  return {
    tools: {[SHOW_CANVAS]: tool},
    sections: [{slot: 'app', title: 'Canvas', body: SECTION}],
  };
}
