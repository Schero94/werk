import {mkdir, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

import {
  answerReviewQuestion,
  generateReviewFindings,
  generateReviewGuideSteps,
  resolveModel,
} from '@n8n-loop/core';
import {
  EMPTY_REVIEW,
  type ReviewFindings,
  type ReviewGuide,
  type ReviewQuestion,
  ReviewState,
} from '@n8n-loop/protocol/host-api/review';
import type {FileDiff} from '@n8n-loop/protocol/host-api/types';

import type {AppContext} from '../app-context';
import {eventsTranscript} from '../memory-watch/transcript';
import {readJsonFileAsync} from '../stores/json-file';

const reviewPath = (threadDir: string) => join(threadDir, 'review.json');

/** A thread's saved review, or an empty one when none was saved or the file can't be read. */
export async function readReview(threadDir: string): Promise<ReviewState> {
  return readJsonFileAsync(reviewPath(threadDir), EMPTY_REVIEW, {
    parse: raw => ReviewState.parse(raw),
  });
}

export async function writeReview(
  threadDir: string,
  state: ReviewState,
): Promise<void> {
  await mkdir(threadDir, {recursive: true});
  // Written aside then moved, so a crash mid-write never leaves half a file.
  const tmp = `${reviewPath(threadDir)}.tmp`;
  await writeFile(tmp, JSON.stringify(state));
  await rename(tmp, reviewPath(threadDir));
}

type Diffs = (
  threadId: string,
  paths: string[],
) => (FileDiff | {error: string})[] | Promise<(FileDiff | {error: string})[]>;

/** The whole diff the model reads, capped so a huge change still fits; past the cap files are listed by name only. */
const DIFF_BUDGET = 120_000;
const FILE_BUDGET = 16_000;

/** A file's change as unified-ish hunks: removed and added lines with a little context. */
export function compactDiff(original: string, modified: string): string {
  const a = original.split('\n');
  const b = modified.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;

  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }

  const ctx = 3;
  const out: string[] = [`@@ line ${start + 1} @@`];
  for (const line of a.slice(Math.max(0, start - ctx), start))
    out.push(`  ${line}`);
  for (const line of a.slice(start, endA + 1)) out.push(`- ${line}`);
  for (const line of b.slice(start, endB + 1)) out.push(`+ ${line}`);
  for (const line of b.slice(endB + 1, endB + 1 + ctx)) out.push(`  ${line}`);

  return out.join('\n');
}

/** Past this many line pairs the changed middle isn't matched up line by line, and shows as removed then added. */
const MATCH_LIMIT = 4_000_000;

/** How the changed middle of two files lines up: kept, removed and added lines in order, by longest common run. */
function matchLines(a: string[], b: string[]): ('=' | '-' | '+')[] {
  if (a.length * b.length > MATCH_LIMIT)
    return [...a.map(() => '-' as const), ...b.map(() => '+' as const)];

  const w = b.length + 1;
  // common[i * w + j]: the longest common run of a from i and b from j.
  const common = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      common[i * w + j] =
        a[i] === b[j]
          ? common[(i + 1) * w + j + 1]! + 1
          : Math.max(common[(i + 1) * w + j]!, common[i * w + j + 1]!);

  const ops: ('=' | '-' | '+')[] = [];
  let i = 0;
  let j = 0;

  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      ops.push('=');
      i++;
      j++;
    } else if (
      j >= b.length ||
      (i < a.length && common[(i + 1) * w + j]! >= common[i * w + j + 1]!)
    ) {
      ops.push('-');
      i++;
    } else {
      ops.push('+');
      j++;
    }
  }

  return ops;
}

/**
 * A file's change as hunks where each kept or added line carries its line number in the file as it is now, so the
 * model can point at lines. Unchanged runs past a little context are cut to a marker.
 */
export function numberedDiff(original: string, modified: string): string {
  const a = original === '' ? [] : original.split('\n');
  const b = modified === '' ? [] : modified.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;

  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const ops = [
    ...Array.from({length: start}, () => '=' as const),
    ...matchLines(a.slice(start, endA), b.slice(start, endB)),
    ...Array.from({length: b.length - endB}, () => '=' as const),
  ];

  const width = String(b.length).length;
  const rows: {changed: boolean; text: string}[] = [];
  let i = 0;
  let j = 0;

  for (const op of ops) {
    if (op === '-') {
      rows.push({changed: true, text: `- ${' '.repeat(width)} ${a[i++]}`});
    } else {
      const n = String(j + 1).padStart(width);
      rows.push({
        changed: op === '+',
        text: `${op === '+' ? '+' : ' '} ${n} ${b[j]}`,
      });

      j++;
      if (op === '=') i++;
    }
  }

  const ctx = 3;
  const near = rows.map(() => false);
  rows.forEach((r, k) => {
    if (!r.changed) return;
    for (
      let x = Math.max(0, k - ctx);
      x <= Math.min(rows.length - 1, k + ctx);
      x++
    )
      near[x] = true;
  });

  const out: string[] = [];
  rows.forEach((r, k) => {
    if (near[k]) out.push(r.text);
    else if (k === 0 || near[k - 1]) out.push('…');
  });

  return out.join('\n');
}

function diffText(
  paths: string[],
  diffs: (FileDiff | {error: string})[],
  format: (original: string, modified: string) => string = compactDiff,
) {
  let used = 0;

  return paths
    .map((path, i) => {
      const d = diffs[i];
      if (!d || 'error' in d) return `### ${path}\n(could not read the diff)`;

      const status =
        d.original === '' ? 'new file' : d.modified === '' ? 'deleted' : '';

      let body = format(d.original, d.modified);
      if (body.length > FILE_BUDGET)
        body = `${body.slice(0, FILE_BUDGET)}\n[…]`;
      if (used + body.length > DIFF_BUDGET)
        return `### ${path} ${status}\n(diff left out for length)`;
      used += body.length;

      return `### ${path} ${status}\n${body}`;
    })
    .join('\n\n');
}

/** The end of the conversation, which says what the change was for. */
async function conversation(ctx: AppContext, threadId: string, max = 12_000) {
  try {
    const text = eventsTranscript(ctx.store.loadThread(threadId).events);

    return text.length > max ? `[…]\n${text.slice(-max)}` : text;
  } catch {
    return '';
  }
}

export function reviewHandlers(ctx: AppContext, diffs: Diffs) {
  const {store, settings} = ctx;

  const dir = (threadId: string) => {
    if (!store.thread(threadId)) throw new Error('Thread not found.');

    return store.attachmentsDir(threadId);
  };

  function model(threadId: string, preferSubagent: boolean) {
    const config =
      (preferSubagent
        ? settings.subagentModelFor(store.thread(threadId)?.subagentModelId)
        : undefined) ?? settings.modelFor(store.thread(threadId)?.modelId);

    const connection = config && settings.connection(config.id);
    if (!connection)
      throw new Error('There is no model to use. Add one in Settings.');

    return resolveModel(connection.config, connection.keys, connection.env);
  }

  // One write at a time per thread, so a slow save never lands over a newer one.
  const writes = new Map<string, Promise<void>>();

  const save = (threadId: string, change: (s: ReviewState) => ReviewState) => {
    const next = (writes.get(threadId) ?? Promise.resolve()).then(async () =>
      writeReview(dir(threadId), change(await readReview(dir(threadId)))),
    );

    writes.set(
      threadId,
      next.catch(() => {}),
    );

    return next;
  };

  return {
    getReview: (threadId: string) => readReview(dir(threadId)),

    saveReview: (threadId: string, state: ReviewState) =>
      // The guide and the findings are the host's to make; a page that loaded before they were made mustn't drop them.
      save(threadId, prev => ({
        ...state,
        guide: state.guide ?? prev.guide,
        findings: state.findings ?? prev.findings,
      })),

    async generateReviewGuide(
      threadId: string,
      paths: string[],
      fingerprint: string,
    ): Promise<ReviewGuide> {
      const loaded = await diffs(threadId, paths);
      const {model: m, providerOptions} = model(threadId, false);
      const proposed = await generateReviewGuideSteps({
        model: m,
        providerOptions,
        conversation: await conversation(ctx, threadId),
        diff: diffText(paths, loaded),
        paths,
      });

      // Keep only real paths, each once; files the model skipped go in a last step so none go missing.
      const left = new Set(paths);
      const steps: ReviewGuide['steps'] = proposed.flatMap((s, i) => {
        const files = s.files.filter(f => left.delete(f.path));

        return files.length
          ? [
              {
                id: `s${i + 1}`,
                title: s.title,
                why: s.why,
                supporting: s.supporting,
                files,
              },
            ]
          : [];
      });

      if (left.size)
        steps.push({
          id: 'other',
          title: 'Other changes',
          why: 'Files the guide didn’t place in a step.',
          supporting: true,
          files: [...left].map(path => ({path, note: ''})),
        });

      const guide = {fingerprint, steps};
      await save(threadId, prev => ({...prev, guide}));

      return guide;
    },

    async reviewChanges(
      threadId: string,
      paths: string[],
      fingerprint: string,
    ): Promise<ReviewFindings> {
      const loaded = await diffs(threadId, paths);
      const {model: m, providerOptions} = model(threadId, false);
      const proposed = await generateReviewFindings({
        model: m,
        providerOptions,
        conversation: await conversation(ctx, threadId),
        diff: diffText(paths, loaded, numberedDiff),
        paths,
      });

      // Keep findings on lines that exist in a changed file as it is now; a deleted file has no lines to put them on.
      const lineCount = new Map<string, number>();
      paths.forEach((path, i) => {
        const d = loaded[i];
        if (d && !('error' in d) && d.modified !== '')
          lineCount.set(path, d.modified.split('\n').length);
      });

      const findings: ReviewFindings['findings'] = proposed.findings.flatMap(
        (f, i) => {
          const lines = lineCount.get(f.path);
          if (!lines) return [];
          const clamp = (n: number) =>
            Math.min(lines, Math.max(1, Math.round(n) || 1));

          const startLine = clamp(Math.min(f.startLine, f.endLine));
          const endLine = clamp(Math.max(f.startLine, f.endLine));

          return [
            {
              id: `f${i + 1}`,
              path: f.path,
              startLine,
              endLine,
              severity: f.severity,
              title: f.title,
              comment: f.comment,
              suggestion: f.suggestion.trim() ? f.suggestion : undefined,
            },
          ];
        },
      );

      const result = {fingerprint, summary: proposed.summary, findings};
      await save(threadId, prev => ({...prev, findings: result}));

      return result;
    },

    async askReview(threadId: string, q: ReviewQuestion): Promise<string> {
      const state = await readReview(dir(threadId));
      const step = q.stepId
        ? state.guide?.steps.find(s => s.id === q.stepId)
        : undefined;

      const paths = step
        ? step.files.map(f => f.path)
        : q.path
          ? [q.path]
          : (state.guide?.steps.flatMap(s => s.files.map(f => f.path)) ?? []);

      const about = [
        step && `The review step "${step.title}": ${step.why}`,
        q.path && `File: ${q.path}`,
        q.code &&
          `Selected ${q.side === 'old' ? 'removed ' : ''}lines ${q.startLine}–${q.endLine}:\n${q.code}`,
      ]
        .filter(Boolean)
        .join('\n');

      const loaded = paths.length ? await diffs(threadId, paths) : [];
      const {model: m, providerOptions} = model(threadId, true);
      const text = await answerReviewQuestion({
        model: m,
        providerOptions,
        conversation: await conversation(ctx, threadId, 8000),
        diff: diffText(paths, loaded),
        about: about || 'The change as a whole.',
        question: q.question,
        earlier: q.earlier,
      });

      return text || 'No answer came back.';
    },
  };
}
