import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

import {type ExtraTools, fail, ok, toolFromDef} from '@rokura/core';
import {SHOW_CANVAS} from '@rokura/protocol/host-api/canvas';
import {previewKey} from '@rokura/protocol/host-api/preview';
import {z} from 'zod';

import {canvasDocument, KIT_REFERENCE} from './canvas-kit';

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
});

const DESCRIPTION = `Teach the user something visually: show a page you write as HTML in the chat. Use whatever form explains it best: a flowchart, sequence or architecture diagram, a line, bar or scatter chart, current vs proposed architecture, an annotated walkthrough, a table. The app wraps it in its design kit (theme, layout classes, arrows, flowchart, chart and sequence helpers, a step player), so plain HTML looks like the app. No build step; runs sandboxed without network access.`;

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
- The canvas explains; it doesn't stand in for a UI. When the question is how something could look or feel, people judge best by trying it, so prototype it with show_preview.

${KIT_REFERENCE}`;

/** The canvas tool for one thread: each call's page is saved under the thread, where show_preview's pages are served. */
export function canvasTools({threadDir}: {threadDir: string}): ExtraTools {
  const tool = toolFromDef({
    description: DESCRIPTION,
    schema,
    async run(input, ctx) {
      if (!ctx.callId)
        return fail('This call has no id to keep the canvas under.');
      const dir = join(threadDir, 'previews', previewKey(ctx.callId));

      try {
        await mkdir(dir, {recursive: true});
        await writeFile(
          join(dir, 'index.html'),
          canvasDocument(input.title, input.html),
        );
      } catch (err) {
        return fail((err as Error).message);
      }

      return ok(
        "Showing the canvas in the chat. Script errors aren't reported back, so ask the user if it looks right.",
        input.title,
      );
    },
  });

  return {
    tools: {[SHOW_CANVAS]: tool},
    sections: [{slot: 'app', title: 'Canvas', body: SECTION}],
  };
}
