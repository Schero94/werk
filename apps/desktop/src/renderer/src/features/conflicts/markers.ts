/**
 * Git's conflict markers, read and resolved block by block. A conflicted file is plain text with blocks like
 *
 *   <<<<<<< HEAD
 *   one side
 *   ||||||| base        (only with merge.conflictStyle diff3 or zdiff3)
 *   what both started from
 *   =======
 *   the other side
 *   >>>>>>> main
 *
 * The first side is what was checked out ("ours"), the second what came in ("theirs"). Which of them is the user's
 * depends on what wrote them (in a rebase the first side is the branch being rebased onto), so that is left to the page.
 */

export interface ConflictBlock {
  kind: 'conflict';
  /** The first side, between <<<<<<< and ======= (or |||||||), with its line endings. */
  ours: string;
  /** What both sides started from, when git wrote it. */
  base: string | null;
  /** The second side, between ======= and >>>>>>>. */
  theirs: string;
  oursLabel: string;
  theirsLabel: string;
  /** The block exactly as it is in the file, markers included. */
  raw: string;
}

export type Segment = {kind: 'text'; text: string} | ConflictBlock;

/** Which of a block's two sides to keep, in the order git wrote them, or both one after the other. */
export type Choice = 'ours' | 'theirs' | 'both';

const isMarker = (line: string, mark: string) => {
  if (!line.startsWith(mark)) return false;
  const next = line[mark.length];

  return next === undefined || next === ' ' || next === '\n' || next === '\r';
};

const label = (line: string, mark: string) => line.slice(mark.length).trim();

/** Splits a file into plain text and conflict blocks. Markers that don't close are left as plain text. */
export function parseConflicts(text: string): Segment[] {
  const lines = text.split(/(?<=\n)/);
  const segments: Segment[] = [];
  let plain = '';
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    if (!isMarker(line, '<<<<<<<')) {
      plain += line;
      i++;
      continue;
    }

    const block = readBlock(lines, i);

    if (!block) {
      plain += line;
      i++;
      continue;
    }

    if (plain) segments.push({kind: 'text', text: plain});
    plain = '';
    segments.push(block.block);
    i = block.next;
  }

  if (plain) segments.push({kind: 'text', text: plain});

  return segments;
}

function readBlock(
  lines: string[],
  start: number,
): {block: ConflictBlock; next: number} | null {
  const oursLabel = label(lines[start]!, '<<<<<<<');
  const parts: string[] = [''];
  let base: string | null = null;
  let stage: 'ours' | 'base' | 'theirs' = 'ours';

  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (isMarker(line, '<<<<<<<')) return null;

    if (stage === 'ours' && isMarker(line, '|||||||')) {
      stage = 'base';
      base = '';
      continue;
    }

    if (stage !== 'theirs' && isMarker(line, '=======')) {
      stage = 'theirs';
      parts.push('');
      continue;
    }

    if (stage === 'theirs' && isMarker(line, '>>>>>>>')) {
      return {
        block: {
          kind: 'conflict',
          ours: parts[0]!,
          base,
          theirs: parts[1]!,
          oursLabel,
          theirsLabel: label(line, '>>>>>>>'),
          raw: lines.slice(start, i + 1).join(''),
        },
        next: i + 1,
      };
    }

    if (stage === 'base') base += line;
    else parts[parts.length - 1] += line;
  }

  return null;
}

/** Text that ends a line, so two sides kept one after the other don't run together. */
const endLine = (s: string) => (s === '' || s.endsWith('\n') ? s : `${s}\n`);

/** The text a block resolves to for a choice; keeping both keeps git's order. */
function resolveBlock(block: ConflictBlock, choice: Choice): string {
  if (choice === 'ours') return block.ours;
  if (choice === 'theirs') return block.theirs;

  return endLine(block.ours) + block.theirs;
}

/** The file with the conflict block at `index` (counting only blocks) replaced by its resolution. */
export function choose(text: string, index: number, choice: Choice): string {
  let seen = -1;

  return parseConflicts(text)
    .map(s => {
      if (s.kind === 'text') return s.text;
      seen++;

      return seen === index ? resolveBlock(s, choice) : s.raw;
    })
    .join('');
}

export const countConflicts = (text: string) =>
  parseConflicts(text).filter(s => s.kind === 'conflict').length;
