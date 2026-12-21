import type {Observation} from './types.ts';

const HINT_TAGS = 'current-task|suggested-response|durable|working-set';

export const SECTION_TAGS = `observations|${HINT_TAGS}`;

/** The rest of a line that opens a section: nothing, or the whole block. Prose that starts with a tag has neither. */
const OPENER_REST = `(?:[ \\t]*(?=\\r?\\n|$)|[^\\n]*</(?:${SECTION_TAGS})>[ \\t]*(?=\\r?\\n|$))`;

/** Where the next section starts, on a line of its own. */
export const NEXT_SECTION = `\\n[ \\t]*<(?:${SECTION_TAGS})>${OPENER_REST}`;

/**
 * Another section's block among the observations, up to its closing tag. One that was never closed ends at the next
 * section or blank line: observations written later follow it there, and keeping some of a hint beats losing those.
 */
const LEAKED_SECTION = new RegExp(
  `(?:^|\\n)[ \\t]*<(${HINT_TAGS})>(?=${OPENER_REST})(?:(?:(?!${NEXT_SECTION})[\\s\\S])*?</\\1>|[\\s\\S]*?(?=\\r?\\n[ \\t]*\\r?\\n|${NEXT_SECTION}|$))`,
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
