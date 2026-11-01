import {randomUUID} from 'node:crypto';
import {mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {basename, extname, join} from 'node:path';

import type {AttachmentReader} from '@rokura/core';
import type {Attachment} from '@rokura/protocol';
import {type NativeImage, nativeImage, shell} from 'electron';

import {type AttachmentInput, MAX_ATTACHMENT_BYTES} from '../shared/inputs';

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

  bytes = downscale(bytes, mediaType);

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

export function attachmentPreview(dir: string, id: string): string | null {
  const image = nativeImage.createFromPath(storedFile(dir, id));

  return image.isEmpty() ? null : fit(image, PREVIEW_EDGE).toDataURL();
}

/** The stored image at full size, keeping its format (so GIFs stay animated). */
export async function attachmentImage(
  dir: string,
  id: string,
): Promise<string | null> {
  const file = storedFile(dir, id);
  const mediaType = mediaTypeOf(id);

  if (mediaType.startsWith('image/')) {
    const bytes = await readFile(file).catch(() => null);

    return bytes && `data:${mediaType};base64,${bytes.toString('base64')}`;
  }

  // Pasted images may be stored without an extension; let Electron sniff them.
  const image = nativeImage.createFromPath(file);

  return image.isEmpty() ? null : image.toDataURL();
}

/**
 * Opens the thread's copy of an attachment in its default app. Only types the app knows (images, PDFs, text, HTML) open:
 * anything else could be an app or a script.
 */
export async function openAttachment(dir: string, id: string): Promise<void> {
  if (!MEDIA_TYPES[extname(id).toLowerCase()])
    throw new Error("This kind of file can't be opened from here.");
  const error = await shell.openPath(storedFile(dir, id));
  if (error) throw new Error(error);
}

function storedFile(dir: string, id: string): string {
  if (basename(id) !== id) throw new Error('Invalid attachment.');

  return join(dir, id);
}

/** Shrinks PNG and JPEG images to the size the model gets, keeping their format. Others are kept as they are. */
function downscale(bytes: Buffer, mediaType: string): Buffer {
  if (mediaType !== 'image/png' && mediaType !== 'image/jpeg') return bytes;
  const image = nativeImage.createFromBuffer(bytes);
  const {width, height} = image.getSize();
  if (image.isEmpty() || Math.max(width, height) <= MAX_IMAGE_EDGE)
    return bytes;
  const small = fit(image, MAX_IMAGE_EDGE);

  return mediaType === 'image/png' ? small.toPNG() : small.toJPEG(85);
}

function fit(image: NativeImage, edge: number): NativeImage {
  const {width, height} = image.getSize();
  if (Math.max(width, height) <= edge) return image;

  return width >= height
    ? image.resize({width: edge, quality: 'good'})
    : image.resize({height: edge, quality: 'good'});
}
