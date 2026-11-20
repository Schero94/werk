/**
 * What the message box holds: plain text runs, link chips, which stand for their full URL, and image chips, which
 * stand for an attached image by its attachment key.
 */
export type Segment = string | {url: string} | {image: string};

/** An attached image a chip in the box can point at; chips are numbered by its place in this list. */
export interface ImageRef {
  key: string;
  preview?: string;
}

/** How an image chip reads in text, e.g. `[Image 2]`, from its place among the attached images. */
export function imageLabel(images: readonly ImageRef[], key: string): string {
  const at = images.findIndex(i => i.key === key);

  return at < 0 ? '' : `[Image ${at + 1}]`;
}

/** The message as sent and stored: each link chip becomes its full URL again, each image chip its `[Image n]`. */
export function segmentsToText(
  segments: Segment[],
  images: readonly ImageRef[] = [],
): string {
  return segments
    .map(s => {
      if (typeof s === 'string') return s;

      return 'url' in s ? s.url : imageLabel(images, s.image);
    })
    .join('');
}

/** The `[Image n]` written for each image chip, read back into chips for the given image keys, in order. */
export function imageTokensToSegments(
  text: string,
  keys: readonly string[],
): Segment[] {
  const out: Segment[] = [];
  let at = 0;

  for (const m of text.matchAll(/\[Image (\d+)\]/g)) {
    const key = keys[Number(m[1]) - 1];
    if (!key) continue;
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push({image: key});
    at = m.index + m[0].length;
  }

  if (at < text.length) out.push(text.slice(at));

  return out;
}

/** A URL standing on its own between spaces or line breaks, as a chip leaves it in the text. */
const STANDALONE_URL_RE = /(?<=^|\s)https?:\/\/[^\s<>"'`]+(?=\s|$)/g;

/** Saved text back into segments: each URL standing on its own becomes a chip again. */
export function textToSegments(text: string): Segment[] {
  const out: Segment[] = [];
  let at = 0;

  for (const m of text.matchAll(STANDALONE_URL_RE)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push({url: m[0]});
    at = m.index + m[0].length;
  }

  if (at < text.length) out.push(text.slice(at));

  return out;
}
