/** A line that carries on the block above it even after a blank line: an indented line, a list item, a quote or a table row. */
const CONTINUES = /^(\s|[-*+]\s|\d+[.)]\s|>|\|)/;
/** A fence opening or closing a code block. */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
/** A reference definition or footnote, which may be used from any other block. */
const DEFINITION = /^ {0,3}\[[^\]]+\]:/m;

/**
 * Splits markdown into top-level blocks that each render the same on their own as within the whole, so a streamed reply
 * re-renders only its last block. Splits at blank lines outside code fences, and never before a line that would carry
 * on the block above (a list's next item, an indented line). Text with reference links or footnotes stays whole.
 */
export function markdownBlocks(text: string): string[] {
  if (DEFINITION.test(text)) return [text];
  const blocks: string[] = [];
  let current: string[] = [];
  let fence: string | null = null;
  let blank = false;

  for (const line of text.split('\n')) {
    const marker = FENCE.exec(line)?.[1];

    if (fence) {
      current.push(line);
      if (marker && marker[0] === fence[0] && marker.length >= fence.length)
        fence = null;
      blank = false;
      continue;
    }

    if (blank && line.trim() && !CONTINUES.test(line) && current.length) {
      blocks.push(current.join('\n'));
      current = [];
    }

    if (marker) fence = marker;
    current.push(line);
    blank = !line.trim();
  }

  if (current.length) blocks.push(current.join('\n'));

  return blocks;
}

/** Whether a block ends inside a code fence that hasn't been closed yet, as one being streamed does. */
export function endsInOpenFence(block: string): boolean {
  let fence: string | null = null;

  for (const line of block.split('\n')) {
    const marker = FENCE.exec(line)?.[1];
    if (!marker) continue;
    if (!fence) fence = marker;
    else if (marker[0] === fence[0] && marker.length >= fence.length)
      fence = null;
  }

  return fence !== null;
}
