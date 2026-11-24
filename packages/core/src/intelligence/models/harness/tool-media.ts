import type {
  FilePart,
  ModelMessage,
  ToolModelMessage,
  ToolResultPart,
} from 'ai';

import {OUTPUT, PART, ROLE} from '../../../shared/constants.ts';

type ToolOutput = ToolResultPart['output'];
type ContentItem = Extract<ToolOutput, {type: 'content'}>['value'][number];

/** Said in a tool's result in place of the images moved to the message after it. */
export const MOVED_NOTE = '[Image attached in the next message.]';
/** Opens the message that carries the images tools returned. */
export const ATTACHED_INTRO = 'Images the tool results above returned:';

/**
 * The conversation with images tools returned moved out of the tool results into a user message right after them, for
 * APIs whose tool results only take text, e.g. OpenAI-compatible chat completions. Sent inside a tool result, the
 * image would reach such an API as its base64 text, which costs a token for every few bytes.
 *
 * Each result keeps its text with a note in place of the images. A run of tool messages gets one user message after it,
 * so the results still follow their calls directly. Messages without images are reused.
 */
export function moveToolMedia(messages: ModelMessage[]): ModelMessage[] {
  if (!messages.some(hasToolMedia)) return messages;
  const out: ModelMessage[] = [];
  let moved: FilePart[] = [];

  const flush = () => {
    if (moved.length === 0) return;
    out.push({
      role: ROLE.user,
      content: [{type: PART.text, text: ATTACHED_INTRO}, ...moved],
    });

    moved = [];
  };

  for (const m of messages) {
    if (m.role !== ROLE.tool) {
      flush();
      out.push(m);
      continue;
    }

    if (!hasToolMedia(m)) {
      out.push(m);
      continue;
    }

    const content = m.content.map(p => {
      if (p.type !== PART.toolResult || p.output.type !== OUTPUT.content)
        return p;
      const files = p.output.value.filter(isMedia);
      if (files.length === 0) return p;
      moved.push(...files.map(toFilePart));
      const text = p.output.value
        .filter(
          (item): item is Extract<ContentItem, {type: 'text'}> =>
            item.type === PART.text,
        )
        .map(item => item.text)
        .concat(MOVED_NOTE)
        .join('\n\n');

      return {...p, output: {type: OUTPUT.text, value: text}};
    });

    out.push({...m, content} as ToolModelMessage);
  }

  flush();

  return out;
}

function hasToolMedia(m: ModelMessage): boolean {
  return (
    m.role === ROLE.tool &&
    m.content.some(
      p =>
        p.type === PART.toolResult &&
        p.output.type === OUTPUT.content &&
        p.output.value.some(isMedia),
    )
  );
}

type FileItem = Extract<ContentItem, {type: 'file'}>;

/** An image or other file a tool returned as bytes or a URL; text files and provider references stay put. */
function isMedia(item: ContentItem): item is FileItem {
  return (
    item.type === PART.file &&
    (item.data.type === 'data' || item.data.type === 'url')
  );
}

function toFilePart(item: FileItem): FilePart {
  return {
    type: PART.file,
    data: item.data,
    mediaType: item.mediaType,
    ...(item.filename ? {filename: item.filename} : {}),
  };
}
