import type { ModelMessage } from "ai";
import { renderNotes } from "../../context/context-block.ts";
import { PART, ROLE } from "../constants.ts";
import { latestResume, marksOf, turnStarts } from "./marks.ts";
import type { Observation, Resume } from "./types.ts";

/**
 * The conversation as the model is sent it: the whole history, or after a resume, the observations followed by the
 * history from where the resume started. It depends only on the history, so every call after a resume sends the same
 * prefix and stays cached.
 */
export function modelView(messages: readonly ModelMessage[]): readonly ModelMessage[] {
  const resume = latestResume(messages);
  if (!resume) return messages;
  const { observation } = marksOf(messages[resume.observation]);
  const first = messages[resume.from];
  if (!observation || first?.role !== ROLE.user) return messages;

  const memory = { type: PART.text, text: renderMemory(observation, resume) };
  const content = typeof first.content === "string" ? [{ type: PART.text, text: first.content }] : first.content;
  return [{ ...first, content: [memory, ...content] }, ...messages.slice(resume.from + 1)];
}

/** The observations as the agent is given them, and how to use them; after Mastra's context prompt. */
function renderMemory(observation: Observation, resume: Resume): string {
  const { observations, currentTask, suggestedResponse } = observation;
  const notes = [
    "The following observations block contains your memory of earlier parts of this current conversation. Everything recorded here (including file paths, ids and tool results) came from this conversation and is available for you to reuse.",
    `<observations>\n${observations}\n</observations>`,
    "When observations conflict, the newer one supersedes the older. What the user said is authoritative; what you only proposed isn't a fact unless the user adopted it; what you did (edited a file, ran a command) is a record of what happened. Call read_history to see a turn or tool result in full when you need details the observations left out.",
  ];
  if (currentTask) notes.push(`<current-task>\n${currentTask}\n</current-task>`);
  if (suggestedResponse) notes.push(`<suggested-response>\n${suggestedResponse}\n</suggested-response>`);
  if (resume.changed.length) {
    notes.push(
      `These files changed since the observations were written; read them again before relying on what the observations say about them: ${resume.changed.join(", ")}`,
    );
  }
  notes.push(
    "Continue naturally with the conversation and respond to the latest message, which takes priority. Don't mention memory, observations or missing messages.",
  );
  return renderNotes(notes);
}

/**
 * Where a resume starts sending the history verbatim: the previous turn, so the agent keeps the exchange it's most
 * likely to build on, unless that turn alone is too big to be worth keeping; then the current one. Never past what
 * the observation covers. Undefined when that leaves nothing to condense.
 */
export function resumeFrom(
  messages: readonly ModelMessage[],
  turnStart: number,
  covers: number,
  maxKeptChars: number,
): number | undefined {
  const starts = turnStarts(messages).filter((i) => i <= Math.min(turnStart, covers));
  const previous = starts.filter((i) => i < turnStart).at(-1);
  const keepPrevious =
    previous !== undefined && JSON.stringify(messages.slice(previous, turnStart)).length <= maxKeptChars;
  const from = keepPrevious ? previous : starts.at(-1);
  if (!from || messages[from]?.role !== ROLE.user) return undefined;
  return from;
}
