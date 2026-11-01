import {z} from 'zod';

import {isToolOutput} from '../../../execution/tool-output.ts';
import {safeSlice} from '../../../shared/text.ts';
import {defineTool, ok} from './define-tool.ts';

const MAX_READ_LINES = 2000;
const MAX_LINE_CHARS = 2000;

export const readFile = defineTool({
  description:
    'Read a text file from the workspace. Returns lines prefixed with 1-based line numbers. ' +
    'Use offset/limit to page through large files.',
  concurrent: true,
  schema: z.object({
    path: z.string().describe('Workspace path of the file'),
    offset: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe('First line to read (1-based)'),
    limit: z.number().int().min(1).max(MAX_READ_LINES).optional(),
  }),
  files: ({path}) => [path],
  async run({path: p, offset = 1, limit = MAX_READ_LINES}, {sandbox}) {
    // Large tool outputs are saved outside the workspace; their notes point here to page through them.
    const text = (await isToolOutput(p))
      ? await sandbox.readAbsolute(p)
      : await sandbox.readFile(p);

    const lines = text.split('\n');
    const slice = lines.slice(offset - 1, offset - 1 + limit);
    const body = slice
      .map((line, i) => {
        const clipped =
          line.length > MAX_LINE_CHARS
            ? `${safeSlice(line, 0, MAX_LINE_CHARS)}…`
            : line;

        return `${String(offset + i).padStart(6)}|${clipped}`;
      })
      .join('\n');

    const end = offset - 1 + slice.length;
    const more =
      end < lines.length
        ? `\n\n[${lines.length - end} more lines; continue with offset=${end + 1}]`
        : '';

    return ok(
      body + more || '(empty file)',
      `Read ${p} (lines ${offset}-${end} of ${lines.length})`,
    );
  },
});
