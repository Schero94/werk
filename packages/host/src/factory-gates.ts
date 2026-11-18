import {extname} from 'node:path';

/**
 * What the host insists on before it accepts a Factory step, kept apart from `factory.ts` so each rule can be read and
 * tested alone. Every function returns why the proof doesn't hold, or null when it does.
 */

const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);

/** Words a log that shows something failing has. */
const FAILURE =
  /\b(fail(s|ed|ing|ure)?|error|exception|expected|assert(ion)?|not ok)\b|✗|✕|×/i;

/** An image counts as the "before" only when its name says so: any screenshot would otherwise pass. */
const BEFORE_IMAGE = /(^|[/_.-])(repro|before|red|fail|broken|bug)/i;

/** Words that say a check wasn't really done. */
const NOT_DONE =
  /\b(skipped|not driven|not run|not verified|couldn'?t run|could not run|inspected only|code[- ]level only)\b|\[~\]/i;

/** A line that says the user accepted a check that wasn't done. */
const WAIVED = /waived by (the )?user/i;

/** What a summary has to say something about. */
const SUMMARY_TOPICS = [
  ['typecheck', /type-?check/i],
  ['lint', /\blint/i],
  ['tests', /\btests?\b/i],
] as const;

/** The things a heavy user has plenty of; a dataset line names how many. */
const SCALE_LINE =
  /\b(\d[\d,_]{2,})\s*(files?|threads?|projects?|mcp|servers?|messages?|turns?|items?|rows?|entries|memories|skills|automations?|worktrees?)\b/i;

const TIMING = /\b\d+(\.\d+)?\s?(ms|s|sec|seconds|fps)\b/i;
const BASELINE = /\b(before|baseline|budget|main|previous|was)\b/i;

const UI_FILE = /\.(tsx|jsx|css|html|svelte|vue)$/i;
const EMBEDDED_IMAGE = /!\[[^\]]*\]\([^)]+\)/;

export const isImage = (file: string): boolean =>
  IMAGE.has(extname(file).toLowerCase());

interface ProofFile {
  path: string;
  text: string;
}

/** Repro shows the problem failing: a log with a failure in it, or a screenshot named as the "before". */
export function reproProblem(proof: ProofFile[]): string | null {
  const shows = proof.some(p =>
    isImage(p.path) ? BEFORE_IMAGE.test(p.path) : FAILURE.test(p.text),
  );

  return shows
    ? null
    : 'None of the proof shows the problem. Repro needs a log with the failure in it, or a screenshot named repro-… or before-… (any screenshot would pass otherwise).';
}

/** Lines of a text that say something wasn't done and that the user hasn't waived. */
export function notDone(text: string): string[] {
  return text
    .split('\n')
    .filter(l => NOT_DONE.test(l) && !WAIVED.test(l))
    .map(l => l.trim());
}

/**
 * Prove: a summary a person can approve from, with typecheck, lint and tests in it; screenshots when the change can be
 * seen; and nothing left undone that the user hasn't waived.
 */
export function proveProblem(input: {
  summary: string | null;
  changed: string[];
  checkProof: ProofFile[];
}): string | null {
  const summary = input.summary?.trim();
  if (!summary)
    return 'Write proof/summary.md: what changed, one line per check with its proof, and typecheck, lint and tests (or "n/a: why"). A person approves the work from it.';

  const missing = SUMMARY_TOPICS.filter(([, re]) => !re.test(summary));
  if (missing.length)
    return `proof/summary.md says nothing about ${missing.map(([n]) => n).join(', ')}. Run them and link the output, or write "n/a: why".`;

  const slow = perfProblem(summary);
  if (slow) return slow;

  const undone = [
    ...notDone(summary),
    ...input.checkProof.flatMap(p => (isImage(p.path) ? [] : notDone(p.text))),
  ];

  if (undone.length)
    return `Something wasn't done: "${undone[0]}". Do it, or ask the user and write "Waived by user: …" on that line.`;

  if (input.changed.some(f => UI_FILE.test(f))) {
    if (!input.checkProof.some(p => isImage(p.path)))
      return 'The change can be seen, but no check has a screenshot as its proof.';
    if (!EMBEDDED_IMAGE.test(summary))
      return 'The change can be seen: embed the before and after screenshots in proof/summary.md with ![…](path).';
  }

  return null;
}

/**
 * Speed is proven at the size a heavy user has, not on a demo: summary.md needs a "## Performance" section that names
 * the dataset (hundreds or thousands of files, threads, projects, MCP servers…), the timings measured on it, and what
 * they are compared with (main before the change, or a budget). Only the user can waive it.
 */
export function perfProblem(summary: string): string | null {
  const text = section(summary, 'performance');
  if (text === null)
    return 'proof/summary.md needs a "## Performance" section: the feature timed on a large dataset (e.g. `loopctl seed scale`: 25 projects, 2000 files each, 300 threads, 40 MCP servers), with the timings and what they are compared with.';
  if (WAIVED.test(text)) return null;
  if (!SCALE_LINE.test(text))
    return 'Performance must name the dataset it ran on, with counts in the hundreds or more, e.g. "300 threads, 2000 files, 40 MCP servers". A demo-sized seed proves nothing about speed.';
  if (!TIMING.test(text))
    return 'Performance has no timings. Measure the feature on that dataset (p50 and p95 in ms) and write the numbers.';

  return BASELINE.test(text)
    ? null
    : 'Performance has nothing to compare with. Time main before the change, or state the budget, so a reader can see whether it got slower.';
}

/** Review: a design review and a code review in one report; every finding is a checkbox, ticked once fixed or answered. */
export function reviewProblem(text: string): string | null {
  const design = section(text, 'design');
  if (design === null || section(text, 'code') === null)
    return 'The report needs a "## Design" and a "## Code" section.';
  if (!/^\s*reference\s*:\s*\S+/im.test(design))
    return 'Design must name the reference it compared with, e.g. "Reference: command-palette.tsx".';

  const open = text.split('\n').filter(l => /^\s*[-*]\s*\[ \]/.test(l));

  return open.length
    ? `${open.length} finding${open.length === 1 ? ' is' : 's are'} still open: "${open[0]!.trim()}". Fix or answer each, then tick it.`
    : null;
}

/** Verify: nothing it couldn't run that the user hasn't waived. */
export function verifyProblem(text: string): string | null {
  const undone = notDone(text);

  return undone.length
    ? `The verifier didn't run everything: "${undone[0]}". Rerun it with the runner subagent, or ask the user and write "Waived by user: …".`
    : null;
}

/** The pull request description carries the screenshots, so a person can approve without opening files. */
export function prBodyProblem(body: string, summary: string): string | null {
  return EMBEDDED_IMAGE.test(summary) && !EMBEDDED_IMAGE.test(body)
    ? 'The PR description has no screenshots. Embed the ones from proof/summary.md with ![…](…), linking the committed files, e.g. https://github.com/<owner>/<repo>/blob/<branch>/<path>?raw=true.'
    : null;
}

/** The text under a `## <name>` heading, up to the next heading; null when there is none. */
function section(text: string, name: string): string | null {
  const lines = text.split('\n');
  const at = lines.findIndex(l =>
    new RegExp(`^#{2,3}\\s*${name}\\b`, 'i').test(l),
  );

  if (at < 0) return null;
  const rest = lines.slice(at + 1);
  const end = rest.findIndex(l => /^#{1,3}\s/.test(l));

  return (end < 0 ? rest : rest.slice(0, end)).join('\n');
}
