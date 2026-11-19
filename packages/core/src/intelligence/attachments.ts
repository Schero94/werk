import type {Attachment} from '@n8n-loop/protocol';
import type {
  FilePart,
  ImagePart,
  ModelMessage,
  TextPart,
  ToolResultPart,
  UserContent,
} from 'ai';

import {DEFAULT_MODEL_INPUTS, OUTPUT, PART, ROLE} from '../shared/constants.ts';
import {formatBytes, looksBinary} from '../shared/file-kind.ts';

/** Reads an attachment's stored bytes. Each host keeps them its own way, outside the saved history. */
export type AttachmentReader = (id: string) => Promise<Uint8Array>;

/** What the model accepts beyond text. */
export interface ModelInputs {
  image: boolean;
  pdf: boolean;
}

/** Text files up to this size are pasted into the message; larger ones are only named. */
const MAX_INLINE_TEXT = 100_000;
/** Stands in for an attachment's bytes in history, so saved threads stay small. Never valid base64. */
const REF_PREFIX = 'rokura-attachment:';
/** An attachment's reference, as history keeps it in place of its bytes. */
export const attachmentRef = (id: string): string => `${REF_PREFIX}${id}`;

/** About what a provider charges for one downscaled image, in characters of text (≈1.6k tokens). */
export const IMAGE_CHARS = 6_400;

export const IMAGE_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

/** The user's message as the model sees it. Images and PDFs are stored as references, resolved per request. */
export async function userContent(
  text: string,
  attachments: readonly Attachment[],
  read: AttachmentReader,
  inputs: ModelInputs,
): Promise<UserContent> {
  if (attachments.length === 0) return text;
  const parts: UserContent = [];
  if (text.trim()) parts.push({type: PART.text, text});

  for (const a of attachments) {
    const ref = attachmentRef(a.id);
    const readable = IMAGE_TYPES.has(a.mediaType)
      ? inputs.image
      : a.mediaType === 'application/pdf' && inputs.pdf;

    if (readable) {
      parts.push({
        type: PART.file,
        data: ref,
        mediaType: a.mediaType,
        filename: a.name,
      });
    } else {
      parts.push({type: PART.text, text: await describe(a, read)});
    }
  }

  return parts;
}

type ToolOutput = ToolResultPart['output'];
type ContentItem = Extract<ToolOutput, {type: 'content'}>['value'][number];

/**
 * A tool's result with images, as history keeps it: the text, then a reference per stored image, resolved per request
 * like an attachment's.
 */
export function toolImageOutput(
  text: string,
  images: readonly {id: string; mediaType: string}[],
): ToolOutput {
  return {
    type: OUTPUT.content,
    value: [
      {type: PART.text, text},
      ...images.map((image): ContentItem => ({
        type: PART.file,
        mediaType: image.mediaType,
        data: {type: 'data', data: attachmentRef(image.id)},
      })),
    ],
  };
}

/**
 * The messages with attachment references replaced by their bytes. Unchanged messages are reused. Images in tool
 * results reach a model that doesn't take images as a note instead, e.g. after the thread switched models.
 */
export async function resolveAttachments(
  messages: readonly ModelMessage[],
  read: AttachmentReader,
  inputs: ModelInputs = DEFAULT_MODEL_INPUTS,
): Promise<ModelMessage[]> {
  return Promise.all(
    messages.map(async m => {
      if (m.role === ROLE.tool) {
        if (!m.content.some(hasToolRef)) return m;
        const content = await Promise.all(
          m.content.map(async p =>
            p.type === PART.toolResult && hasToolRef(p)
              ? {...p, output: await resolveToolOutput(p.output, read, inputs)}
              : p,
          ),
        );

        return {...m, content};
      }

      if (
        m.role !== ROLE.user ||
        typeof m.content === 'string' ||
        !m.content.some(isRef)
      )
        return m;
      const content = await Promise.all(
        m.content.map(async (p): Promise<TextPart | ImagePart | FilePart> => {
          const id = refId(p);
          if (!id) return p;
          let bytes: Uint8Array;

          try {
            bytes = await read(id);
          } catch {
            return {
              type: PART.text,
              text: '[An attached file is no longer available.]',
            };
          }

          return {...(p as FilePart), data: bytes};
        }),
      );

      return {...m, content};
    }),
  );
}

/** How many attachment references the messages hold, for sizing the context. */
export function countAttachmentRefs(messages: readonly ModelMessage[]): number {
  let n = 0;

  for (const m of messages) {
    if (m.role === ROLE.user && typeof m.content !== 'string')
      n += m.content.filter(isRef).length;

    if (m.role === ROLE.tool)
      for (const p of m.content)
        if (p.type === PART.toolResult && p.output.type === OUTPUT.content)
          n += p.output.value.filter(
            item => contentRefId(item) !== undefined,
          ).length;
  }

  return n;
}

async function resolveToolOutput(
  output: ToolOutput,
  read: AttachmentReader,
  inputs: ModelInputs,
): Promise<ToolOutput> {
  if (output.type !== OUTPUT.content) return output;
  const value = await Promise.all(
    output.value.map(async (item): Promise<ContentItem> => {
      const id = contentRefId(item);
      if (id === undefined || item.type !== PART.file) return item;

      if (!inputs.image)
        return {
          type: PART.text,
          text: "[An image this tool returned is left out: this model doesn't take images.]",
        };

      try {
        return {...item, data: {type: 'data', data: await read(id)}};
      } catch {
        return {
          type: PART.text,
          text: '[An image this tool returned is no longer available.]',
        };
      }
    }),
  );

  return {...output, value};
}

function hasToolRef(p: {type: string; output?: ToolOutput}): boolean {
  return (
    p.type === PART.toolResult &&
    p.output?.type === OUTPUT.content &&
    p.output.value.some(item => contentRefId(item) !== undefined)
  );
}

function contentRefId(item: ContentItem): string | undefined {
  if (item.type !== PART.file) return undefined;
  const data = item.data as {type?: string; data?: unknown};

  return data.type === 'data' &&
    typeof data.data === 'string' &&
    data.data.startsWith(REF_PREFIX)
    ? data.data.slice(REF_PREFIX.length)
    : undefined;
}

function refId(p: TextPart | ImagePart | FilePart): string | undefined {
  return p.type === PART.file &&
    typeof p.data === 'string' &&
    p.data.startsWith(REF_PREFIX)
    ? p.data.slice(REF_PREFIX.length)
    : undefined;
}

function isRef(p: TextPart | ImagePart | FilePart): boolean {
  return refId(p) !== undefined;
}

/** A text file's contents, or a note naming a file the model can't see directly. */
async function describe(
  a: Attachment,
  read: AttachmentReader,
): Promise<string> {
  const where = a.path ? ` at ${a.path}` : '';

  if (a.size <= MAX_INLINE_TEXT) {
    const text = decodeText(await read(a.id).catch(() => null));
    if (text !== null)
      return `<attachment name="${a.name}"${a.path ? ` path="${a.path}"` : ''}>\n${text}\n</attachment>`;
  }

  return `[The user attached ${a.name} (${a.mediaType}, ${formatBytes(a.size)})${where}. Its contents can't be shown here; read it with your tools if you need it.]`;
}

function decodeText(bytes: Uint8Array | null): string | null {
  if (!bytes || looksBinary(bytes)) return null;

  try {
    return new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  } catch {
    return null;
  }
}
