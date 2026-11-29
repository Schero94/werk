import {z} from 'zod';

/**
 * A short display string (a label, title or one-line description shown in the UI) capped at `max` characters.
 *
 * Unlike `z.string().max(max)`, values that run over are trimmed with an ellipsis instead of failing validation: a
 * slightly wordy label shouldn't bounce a whole tool call back to the model and cost another step.
 */
export function displayText(
  max: number,
  opts?: {min?: number},
): z.ZodPipe<z.ZodString, z.ZodTransform<string, string>> {
  const base = opts?.min ? z.string().min(opts.min) : z.string();

  return base.transform(value => clipDisplayText(value, max));
}

/** Cuts `text` to at most `max` UTF-16 code units with a trailing ellipsis, never splitting a surrogate pair. */
export function clipDisplayText(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max <= 1) return text.slice(0, Math.max(0, max));

  let cut = max - 1;
  const code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1;

  return `${text.slice(0, cut).trimEnd()}…`;
}
