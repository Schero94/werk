import type {Observation} from './types.ts';

const HINTS = ['current-task', 'suggested-response', 'durable', 'working-set'];
const SECTIONS = ['observations', ...HINTS];

export const SECTION_TAGS = SECTIONS.join('|');

const LINE_END = '[ \\t]*(?=\\r?\\n|$)';

/** A line that opens a section: its tag alone, or the whole block. Prose that starts with a tag is neither. */
const opener = (tags: readonly string[]) =>
  `[ \\t]*(?:${tags.map(tag => `<${tag}>(?:${LINE_END}|[^\\n]*</${tag}>${LINE_END})`).join('|')})`;

/** Where the next section starts, on a line of its own. */
export const NEXT_SECTION = `\\n${opener(SECTIONS)}`;

const BLANK_LINE = '\\r?\\n[ \\t]*\\r?\\n';

/** Where observations written later start: a blank line, then a date or an observation. */
const NEXT_BATCH = `${BLANK_LINE}[ \\t]*(?:Date:|\\* )`;

/**
 * Another section's block among the observations, up to the closing tag that ends one of its lines. One that was never
 * closed ends at the next section or blank line. Neither reaches into observations written later: keeping some of a hint
 * beats losing those.
 */
const LEAKED_SECTION = new RegExp(
  `(?:^|\\n)(?=${opener(HINTS)})[ \\t]*<([a-z-]+)>(?:(?:(?!${NEXT_SECTION}|${NEXT_BATCH})[\\s\\S])*?</\\1>${LINE_END}|[\\s\\S]*?(?=${BLANK_LINE}|${NEXT_SECTION}|$))`,
  'g',
);

/** The observations without the other sections a reply that left out a closing tag mixed into them. */
export function stripLeakedSections(text: string): string {
  return text.replace(LEAKED_SECTION, '').trim();
}

const cleaned = new WeakMap<Observation, Observation>();

/**
 * A saved observation without leaked sections: threads saved before replies were parsed strictly still carry them.
 * Cached, as the history is read at every step.
 */
export function withoutLeakedSections(observation: Observation): Observation {
  const cached = cleaned.get(observation);
  if (cached) return cached;
  const observations = stripLeakedSections(observation.observations);
  // How far a round of shortening got is an offset into the text as it was: the round starts over.
  const {reflecting: _, ...rest} = observation;
  const clean =
    observations === observation.observations.trim()
      ? observation
      : {...rest, observations};

  cleaned.set(observation, clean);

  return clean;
}
