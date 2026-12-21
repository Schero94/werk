import type {Observation} from './types.ts';

const HINT_TAGS = 'current-task|suggested-response|durable|working-set';

export const SECTION_TAGS = `observations|${HINT_TAGS}`;

/**
 * Another section's block among the observations: its tag alone on a line, up to its closing tag, the next section or
 * the end; or the whole block on one line. A line of prose that only starts with a tag is an observation.
 */
const LEAKED_SECTION = new RegExp(
  `(?:^|\\n)[ \\t]*<(${HINT_TAGS})>(?:[^\\n]*</\\1>[ \\t]*(?=\\r?\\n|$)|[ \\t]*(?=\\r?\\n|$)[\\s\\S]*?(?:</\\1>|(?=\\n[ \\t]*<(?:${SECTION_TAGS})>[ \\t]*(?:\\r?\\n|$))|$))`,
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
