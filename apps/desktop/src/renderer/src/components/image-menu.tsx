import {CopyIcon, DownloadIcon} from 'lucide-react';
import type {ReactElement} from 'react';

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {local} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {notify} from '@/lib/notify';

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};

/**
 * Right-clicking `children` (an image the user is viewing) opens a menu to copy the image to the clipboard or save it
 * as a file. Save shows only when the host is on the user's own machine, since it opens a native dialog.
 */
export function ImageMenu({
  name,
  src,
  children,
}: {
  name: string;
  src: string;
  children: ReactElement;
}): ReactElement {
  const api = local();

  const copy = async () => {
    try {
      const png = await asPng(await imageBlob(src));
      await navigator.clipboard.write([new ClipboardItem({'image/png': png})]);

      notify('Copied image');
    } catch (err) {
      notify(`Couldn't copy the image: ${ipcErrorMessage(err)}`, 'error');
    }
  };

  const save = async () => {
    if (!api) return;

    try {
      const blob = await imageBlob(src);
      const path = await api.saveImage(
        fileName(name, blob.type),
        new Uint8Array(await blob.arrayBuffer()),
      );

      if (path) notify('Saved image');
    } catch (err) {
      notify(`Couldn't save the image: ${ipcErrorMessage(err)}`, 'error');
    }
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger render={children} />
      <ContextMenuContent>
        <ContextMenuItem onClick={() => void copy()}>
          <CopyIcon />
          Copy image
        </ContextMenuItem>
        {api && (
          <ContextMenuItem onClick={() => void save()}>
            <DownloadIcon />
            Save image as…
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The image's bytes, from a data URL or the host's preview scheme (both allowed by the page's connect-src). */
async function imageBlob(src: string): Promise<Blob> {
  const res = await fetch(src);
  if (!res.ok) throw new Error(`the image didn't load (${res.status})`);

  return res.blob();
}

/** The clipboard takes images only as PNG; anything else is drawn onto a canvas and read back as one. */
async function asPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;
  // Drawn from a data URL: the page may load those as images, and they never taint the canvas.
  const img = new Image();
  img.src = await dataUrl(blob);
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || 1024;
  canvas.height = img.naturalHeight || 1024;
  canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);

  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      b => (b ? resolve(b) : reject(new Error("it isn't a readable image"))),
      'image/png',
    ),
  );
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('unreadable'));
    reader.readAsDataURL(blob);
  });
}

/** The name to suggest when saving: the attachment's, with the extension of what the bytes really are. */
function fileName(name: string, type: string): string {
  const ext = EXTENSIONS[type];
  if (!ext) return name;
  const dot = name.lastIndexOf('.');
  const current = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (current === ext || (ext === 'jpg' && current === 'jpeg')) return name;
  const base =
    dot > 0 && Object.values(EXTENSIONS).includes(current)
      ? name.slice(0, dot)
      : name;

  return `${base || 'image'}.${ext}`;
}
