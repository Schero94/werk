/**
 * A code review as the message sent to the agent, and back again so the thread can show it as a review rather
 * than raw Markdown. The agent reads the text; the two functions must agree on its shape.
 */
interface ReviewMessageComment {
  path: string;
  /** "line 38", "lines 3–5" or "removed line 6". */
  lines: string;
  /** The first line number in `lines`, for the code's line numbers. */
  startLine: number;
  code: string;
  text: string;
}

export interface ReviewMessage {
  summary: string;
  comments: ReviewMessageComment[];
}

const INTRO = 'I reviewed your changes';

export function formatReviewMessage({
  summary,
  comments,
}: ReviewMessage): string {
  const n = comments.length;
  const intro =
    n === 0
      ? `${INTRO}.`
      : `${INTRO} and left ${n === 1 ? 'a comment' : `${n} comments`}. Please address ${n === 1 ? 'it' : 'each one'}.`;

  const parts = comments.map(
    c =>
      `### ${c.path}, ${c.lines}\n\`\`\`\n${c.code}\n\`\`\`\n${c.text.trim()}`,
  );

  return [intro, summary.trim(), ...parts].filter(Boolean).join('\n\n');
}

const SECTION =
  /^### (.+), ((?:removed )?lines? (\d+)(?:–\d+)?)\n```\n([\s\S]*?)\n```\n([\s\S]*)$/;

/** The review a message holds, or null when it's an ordinary message. */
export function parseReviewMessage(text: string): ReviewMessage | null {
  if (!text.startsWith(INTRO)) return null;
  const [intro, ...rest] = text.split(/\n\n(?=### )/);
  const summary = intro!.replace(/^[^\n]*\n*/, '');
  const comments: ReviewMessageComment[] = [];

  for (const section of rest) {
    const m = SECTION.exec(section.trim());
    if (!m) return null;
    comments.push({
      path: m[1]!,
      lines: m[2]!,
      startLine: Number(m[3]),
      code: m[4]!,
      text: m[5]!.trim(),
    });
  }

  return {summary: summary.trim(), comments};
}
