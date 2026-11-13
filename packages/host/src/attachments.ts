import {randomUUID} from 'node:crypto';
import {mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {basename, extname, join} from 'node:path';

import type {AttachmentReader} from '@n8n-loop/core';
import type {Attachment} from '@n8n-loop/protocol';
import {
  type AttachmentInput,
  MAX_ATTACHMENT_BYTES,
} from '@n8n-loop/protocol/host-api/inputs';

import type {DesktopShell, ImageCodec} from './env';

/** Longest image edge sent to the model; larger images cost more tokens without helping it. */
const MAX_IMAGE_EDGE = 1568;
const PREVIEW_EDGE = 320;

const MEDIA_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.md': 'text/markdown',
  '.html': 'text/html',
  '.txt': 'text/plain',
};

function mediaTypeOf(name: string): string {
  return MEDIA_TYPES[extname(name).toLowerCase()] ?? 'application/octet-stream';
}

/** Copies an attachment into a thread's folder, so the thread keeps it if the original moves. */
export function saveAttachment(
  dir: string,
  input: AttachmentInput,
  images: ImageCodec,
): Attachment {
  let name: string;
  let mediaType: string;
  let bytes: Buffer;

  if ('path' in input) {
    const info = statSync(input.path, {throwIfNoEntry: false});
    if (!info) throw new Error(`${basename(input.path)} no longer exists.`);
    if (info.isDirectory())
      throw new Error(
        "Folders can't be attached. Add them to the project instead.",
      );
    if (info.size > MAX_ATTACHMENT_BYTES)
      throw new Error(`${basename(input.path)} is over 20 MB.`);
    name = basename(input.path);
    mediaType = mediaTypeOf(name);
    bytes = readFileSync(input.path);
  } else {
    name = input.name || 'pasted';
    mediaType = input.mediaType || mediaTypeOf(name);
    bytes = Buffer.from(input.data);
  }

  if (mediaType === 'image/png' || mediaType === 'image/jpeg')
    bytes = images.downscale(bytes, mediaType, MAX_IMAGE_EDGE);

  const ext = extname(name).toLowerCase();
  const id = `${randomUUID()}${/^\.\w{1,10}$/.test(ext) ? ext : ''}`;
  mkdirSync(dir, {recursive: true});
  writeFileSync(join(dir, id), bytes, {mode: 0o600});

  return {
    id,
    name,
    mediaType,
    size: bytes.length,
    ...('path' in input ? {path: input.path} : {}),
  };
}

export function attachmentReader(dir: string): AttachmentReader {
  return id => readFile(storedFile(dir, id));
}

export function attachmentPreview(
  dir: string,
  id: string,
  images: ImageCodec,
): string | null {
  return images.dataUrl(storedFile(dir, id), PREVIEW_EDGE);
}

/** The stored image at full size, keeping its format (so GIFs stay animated). */
export async function attachmentImage(
  dir: string,
  id: string,
  images: ImageCodec,
): Promise<string | null> {
  const file = storedFile(dir, id);
  const mediaType = mediaTypeOf(id);

  if (mediaType.startsWith('image/')) {
    const bytes = await readFile(file).catch(() => null);

    return bytes && `data:${mediaType};base64,${bytes.toString('base64')}`;
  }

  // Pasted images may be stored without an extension; let the codec sniff them.
  return images.dataUrl(file);
}

/**
 * Opens the thread's copy of an attachment in its default app. Only types the app knows (images, PDFs, text, HTML) open:
 * anything else could be an app or a script.
 */
export async function openAttachment(
  dir: string,
  id: string,
  desktop: DesktopShell,
): Promise<void> {
  if (!MEDIA_TYPES[extname(id).toLowerCase()])
    throw new Error("This kind of file can't be opened from here.");
  const error = await desktop.openPath(storedFile(dir, id));
  if (error) throw new Error(error);
}

function storedFile(dir: string, id: string): string {
  if (basename(id) !== id) throw new Error('Invalid attachment.');

  return join(dir, id);
}
