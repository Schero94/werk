import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

import {
  answerReviewQuestion,
  generateReviewGuideSteps,
  resolveModel,
} from '@n8n-loop/core';
import {
  EMPTY_REVIEW,
  type ReviewGuide,
  type ReviewQuestion,
  ReviewState,
} from '@n8n-loop/protocol/host-api/review';
import type {FileDiff} from '@n8n-loop/protocol/host-api/types';

import type {AppContext} from './app-context';
import {eventsTranscript} from './memory-watch/transcript';

const reviewPath = (threadDir: string) => join(threadDir, 'review.json');

/** A thread's saved review, or an empty one when none was saved or the file can't be read. */
export async function readReview(threadDir: string): Promise<ReviewState> {
  try {
    return ReviewState.parse(
      JSON.parse(await readFile(reviewPath(threadDir), 'utf8')),
    );
  } catch {
    return EMPTY_REVIEW;
  }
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

function diffText(paths: string[], diffs: (FileDiff | {error: string})[]) {
  let used = 0;

  return paths
    .map((path, i) => {
      const d = diffs[i];
      if (!d || 'error' in d) return `### ${path}\n(could not read the diff)`;

      const status =
        d.original === '' ? 'new file' : d.modified === '' ? 'deleted' : '';

      let body = compactDiff(d.original, d.modified);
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
      (preferSubagent ? settings.subagentModel : undefined) ??
      settings.modelFor(store.thread(threadId)?.modelId);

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
      // The guide is the host's to write; a page that loaded before it was made mustn't drop it.
      save(threadId, prev => ({...state, guide: state.guide ?? prev.guide})),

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
