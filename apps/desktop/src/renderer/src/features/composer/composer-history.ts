/**
 * Undo and redo for the composer's text box. The box changes its DOM directly for chips (pasting, attaching an image,
 * removing a link), which the browser's own undo doesn't know about, so its undo replays edits against the wrong text.
 * The box keeps its own history of what it held instead, and takes over the browser's undo and redo.
 */

/** A chip counts as one character, so a caret position survives the box being drawn again. */
export interface Caret {
  start: number;
  end: number;
}

export interface Snapshot<S> {
  segments: S[];
  caret: Caret | null;
}

/** Edits of these kinds that follow each other quickly are undone together, like typing a word. */
const RUNS = new Set([
  'insertText',
  'insertCompositionText',
  'deleteContentBackward',
  'deleteContentForward',
  'deleteWordBackward',
  'deleteWordForward',
]);

/** A pause this long between keystrokes starts a new undo step. */
const RUN_GAP_MS = 1000;

const MAX_STEPS = 200;

const isChip = (n: Node): n is HTMLElement =>
  n instanceof HTMLElement && n.contentEditable === 'false';

/** How many characters, chips counting as one, lie between the start of `root` and the point (`node`, `offset`). */
function offsetOf(root: HTMLElement, node: Node, offset: number): number {
  let count = 0;
  let found = false;

  const walk = (parent: Node): void => {
    for (const [i, child] of [...parent.childNodes].entries()) {
      if (found) return;

      if (parent === node && i === offset) {
        found = true;

        return;
      }

      if (child === node && child.nodeType === Node.TEXT_NODE) {
        count += offset;
        found = true;

        return;
      }

      if (child.nodeType === Node.TEXT_NODE)
        count += child.textContent?.length ?? 0;
      else if (isChip(child) || child.nodeName === 'BR') count += 1;
      else walk(child);
    }

    if (parent === node && !found) found = true;
  };

  // A point inside a chip is the chip's start.
  const chip = (
    node instanceof HTMLElement ? node : node.parentElement
  )?.closest('[contenteditable="false"]');

  const parent = chip?.parentNode;

  if (chip && parent && chip !== root && root.contains(chip)) {
    return offsetOf(
      root,
      parent,
      [...parent.childNodes].indexOf(chip as ChildNode),
    );
  }

  walk(root);

  return count;
}

/** The selection in `root` as character offsets, or null when it's elsewhere. */
export function readCaret(root: HTMLElement): Caret | null {
  const sel = window.getSelection();
  if (!sel?.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (
    !root.contains(range.startContainer) ||
    !root.contains(range.endContainer)
  )
    return null;

  return {
    start: offsetOf(root, range.startContainer, range.startOffset),
    end: offsetOf(root, range.endContainer, range.endOffset),
  };
}

/** The DOM point `n` characters into `root`, for a box drawn flat (text nodes and chips side by side). */
function pointAt(root: HTMLElement, n: number): [Node, number] {
  let left = n;

  for (const [i, child] of [...root.childNodes].entries()) {
    const length =
      child.nodeType === Node.TEXT_NODE ? (child.textContent?.length ?? 0) : 1;

    if (child.nodeType === Node.TEXT_NODE && left <= length)
      return [child, left];
    if (child.nodeType !== Node.TEXT_NODE && left === 0) return [root, i];
    left -= length;
  }

  return [root, root.childNodes.length];
}

/** Puts the selection back at character offsets, after the box was drawn again. */
export function placeCaret(root: HTMLElement, caret: Caret | null): void {
  const sel = window.getSelection();
  if (!sel) return;
  const total = offsetOf(root, root, root.childNodes.length);
  const range = document.createRange();
  const at = caret ?? {start: total, end: total};
  range.setStart(...pointAt(root, Math.min(at.start, total)));
  range.setEnd(...pointAt(root, Math.min(at.end, total)));
  sel.removeAllRanges();
  sel.addRange(range);
}

/**
 * The box's history: what it held before each edit, and what was undone, to redo. `now` is what it holds, with the
 * caret kept up to date as it moves, so undoing an edit puts the caret back where the edit was made.
 */
export class History<S> {
  private past: Snapshot<S>[] = [];
  private future: Snapshot<S>[] = [];
  private lastKind: string | null = null;
  private lastAt = 0;
  /** The last character typed was a space, so the next word starts a new step. */
  private afterSpace = false;

  constructor(
    public now: Snapshot<S>,
    private readonly same: (a: S[], b: S[]) => boolean,
  ) {}

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Starts over from `now`, e.g. after the message was sent. */
  reset(now: Snapshot<S>): void {
    this.past = [];
    this.future = [];
    this.now = now;
    this.breakRun();
  }

  /** The caret moved without an edit. */
  moveCaret(caret: Caret | null): void {
    this.now = {...this.now, caret};
  }

  /** The next edit starts a new undo step, e.g. after the caret was moved by hand. */
  breakRun(): void {
    this.lastKind = null;
  }

  /**
   * Records an edit that left the box holding `next`. `kind` is the input type (`insertText`, …) or a name for the
   * box's own edits (`paste`, `insertImage`, …); quick runs of typing or deleting merge into one step.
   */
  record(next: Snapshot<S>, kind: string, data?: string | null): void {
    if (this.same(next.segments, this.now.segments)) {
      this.now = next;

      return;
    }

    const at = Date.now();
    // A word typed after a space starts the next step, so undo takes back a word (and the space after it) at a time.
    const space = kind === 'insertText' && !!data && /^\s+$/.test(data);
    const wordBreak = kind === 'insertText' && this.afterSpace && !space;
    this.afterSpace = space;
    const merge =
      kind === this.lastKind &&
      RUNS.has(kind) &&
      !wordBreak &&
      at - this.lastAt < RUN_GAP_MS;

    if (!merge) {
      this.past.push(this.now);
      if (this.past.length > MAX_STEPS) this.past.shift();
    }

    this.future = [];
    this.now = next;
    this.lastKind = kind;
    this.lastAt = at;
  }

  /** Steps back; what the box should hold now, or null when there's nothing to undo. */
  undo(): Snapshot<S> | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(this.now);
    this.now = prev;
    this.breakRun();

    return prev;
  }

  redo(): Snapshot<S> | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(this.now);
    this.now = next;
    this.breakRun();

    return next;
  }

  /**
   * Rewrites every step with `fix`, e.g. to drop the chips of an image that was removed, so undo never brings back a
   * chip for something no longer there. Steps that end up the same as the one nearer `now` are dropped.
   */
  rewrite(fix: (segments: S[]) => S[]): void {
    const apply = (s: Snapshot<S>) => ({...s, segments: fix(s.segments)});
    this.now = apply(this.now);

    // Both stacks end with the step next to `now`.
    const dedupe = (steps: Snapshot<S>[]) =>
      steps
        .map(apply)
        .filter(
          (s, i, all) =>
            !this.same(s.segments, (all[i + 1] ?? this.now).segments),
        );

    this.past = dedupe(this.past);
    this.future = dedupe(this.future);
  }
}
