/**
 * Strings are cut and joined by UTF-16 code unit, so a cut can fall between the two halves of an emoji or another
 * character outside the Basic Multilingual Plane. The half left over is a lone surrogate, which JSON.stringify writes
 * as an escape like "\ud83d" that strict parsers (Anthropic's among them) reject, failing the whole request.
 */

const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** `text` with any lone surrogate replaced by U+FFFD, the replacement character; the same string when there's none. */
export function wellFormed(text: string): string {
  LONE_SURROGATE.lastIndex = 0;

  return LONE_SURROGATE.test(text)
    ? text.replace(LONE_SURROGATE, '\uFFFD')
    : text;
}

/** `s` cut to `max` characters, with an ellipsis line when it was cut. */
export function clip(s: string, max: number): string {
  return s.length > max ? `${safeSlice(s, 0, max)}\n…` : s;
}

/** Where to cut `text` near `at` without splitting a character in two: `at`, or one before it. */
export function safeCut(text: string, at: number): number {
  if (at <= 0 || at >= text.length)
    return Math.max(0, Math.min(at, text.length));
  const code = text.charCodeAt(at - 1);

  return code >= 0xd800 && code <= 0xdbff ? at - 1 : at;
}

/** Like `text.slice(start, end)`, but never splits a character in two. Negative indices count from the end. */
export function safeSlice(
  text: string,
  start: number,
  end = text.length,
): string {
  const at = (i: number) =>
    safeCut(text, i < 0 ? Math.max(0, text.length + i) : i);

  return text.slice(at(start), at(end));
}

/**
 * `value` with every string in it well-formed, for a request about to be sent. Objects and arrays are copied only
 * where something changed, so in the usual case the same value comes back.
 */
export function wellFormedDeep<T>(value: T): T {
  if (typeof value === 'string') return wellFormed(value) as T;

  if (Array.isArray(value)) {
    let out: unknown[] | undefined;
    value.forEach((item, i) => {
      const fixed = wellFormedDeep(item);
      if (fixed === item) return;
      out ??= [...value];
      out[i] = fixed;
    });

    return (out ?? value) as T;
  }

  if (
    value &&
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    const source = value as Record<string, unknown>;
    let out: Record<string, unknown> | undefined;

    for (const [key, item] of Object.entries(source)) {
      const fixed = wellFormedDeep(item);
      if (fixed === item) continue;
      out ??= {...source};
      out[key] = fixed;
    }

    return (out ?? value) as T;
  }

  return value;
}
