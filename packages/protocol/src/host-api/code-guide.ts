import {z} from 'zod';

/** Presents an ordered explanation anchored to saved workspace files. */
export const SHOW_CODE_GUIDE = 'show_code_guide';
export const MAX_GUIDE_BYTES = 5 * 1024 * 1024;
export const MAX_GUIDE_FILE_BYTES = 1024 * 1024;

const line = z.number().int().positive();
const reference = z
  .object({
    path: z
      .string()
      .min(1)
      .max(4096)
      .describe('The workspace path of a file you have read.'),
    title: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .describe('A short explanation of this step, such as How tools execute.'),
    startLine: line.describe('The first line to highlight, 1-based.'),
    endLine: line.describe(
      'The last line to highlight, inclusive. Keep each reference within 200 lines.',
    ),
    comment: z
      .string()
      .trim()
      .min(1)
      .max(5000)
      .describe(
        'Explain what these lines do and why they matter. Markdown is supported.',
      ),
  })
  .refine(r => r.endLine >= r.startLine, {
    message: 'The end line must not precede the start line.',
  })
  .refine(r => r.endLine - r.startLine < 200, {
    message:
      'Keep each reference within 200 lines. Use another reference for the next section.',
  });

export const CodeGuideInput = z.object({
  title: z.string().trim().min(1).max(100),
  group: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe(
      'Reuse this group to publish a new version. Defaults to the title.',
    ),
  question: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .optional()
    .describe('The question this walkthrough answers, shown in its navigator.'),
  summary: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .optional()
    .describe('A brief answer, shown below the question.'),
  references: z
    .array(reference)
    .min(1)
    .max(30)
    .describe(
      'Code references in reading order. Several may refer to the same file. The host saves the actual files; do not supply code.',
    ),
});

export type CodeGuideInput = z.infer<typeof CodeGuideInput>;

/** A file is captured once per guide version, including uncommitted changes. */
export const CodeGuideSnapshot = z.object({
  title: z.string(),
  question: z.string().optional(),
  summary: z.string().optional(),
  capturedAt: z.number(),
  files: z.array(z.object({path: z.string(), text: z.string()})),
  references: z.array(
    z.object({
      file: z.number().int().nonnegative(),
      title: z.string(),
      startLine: line,
      endLine: line,
      comment: z.string(),
    }),
  ),
});

export type CodeGuideSnapshot = z.infer<typeof CodeGuideSnapshot>;
