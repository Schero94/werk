import type {Attachment} from '@n8n-loop/protocol';
import type {
  FilePart,
  ImagePart,
  ModelMessage,
  TextPart,
  UserContent,
} from 'ai';

import {PART, ROLE} from '../shared/constants.ts';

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
/** About what a provider charges for one downscaled image, in characters of text (≈1.6k tokens). */
export const IMAGE_CHARS = 6_400;

const IMAGE_TYPES = new Set([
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
    const ref = `${REF_PREFIX}${a.id}`;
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

/** The messages with attachment references replaced by their bytes. Unchanged messages are reused. */
export async function resolveAttachments(
  messages: readonly ModelMessage[],
  read: AttachmentReader,
): Promise<ModelMessage[]> {
  return Promise.all(
    messages.map(async m => {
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
  for (const m of messages)
    if (m.role === ROLE.user && typeof m.content !== 'string')
      n += m.content.filter(isRef).length;

  return n;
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

  return `[The user attached ${a.name} (${a.mediaType}, ${formatSize(a.size)})${where}. Its contents can't be shown here; read it with your tools if you need it.]`;
}

function decodeText(bytes: Uint8Array | null): string | null {
  if (!bytes || bytes.subarray(0, 8192).includes(0)) return null;

  try {
    return new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  } catch {
    return null;
  }
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
