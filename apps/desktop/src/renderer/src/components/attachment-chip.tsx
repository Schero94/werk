import {ExternalLinkIcon} from 'lucide-react';
import {useEffect, useState} from 'react';

import {FileIcon, XIcon} from '@/components/icons';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '@/components/ui/dialog';

/** The full-size image, or a way to load it when the thumbnail is only a small preview. */
type FullImage = string | (() => Promise<string | null>);

/**
 * An attached file: a thumbnail for images that have one, otherwise its name.
 * Clicking a thumbnail opens the image in a larger viewer; clicking an HTML page shows it sandboxed; clicking another
 * file opens it in its default app.
 */
export function AttachmentChip({
  name,
  preview,
  full,
  page,
  onOpenExternal,
  onRemove,
}: {
  name: string;
  preview?: string | null;
  /** Defaults to the preview itself. */
  full?: FullImage;
  /** Where an HTML page is served sandboxed, to view it in the app. */
  page?: string;
  /** Opens the file in its default app. */
  onOpenExternal?: () => void;
  onRemove?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toUpperCase() : '';
  const base = dot > 0 ? name.slice(0, dot) : name;
  const label = (
    <>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-surface ring-1 ring-hairline">
        <FileIcon size={15} className="text-muted-ink" />
      </span>
      <span className="flex min-w-0 flex-col items-start text-left leading-tight">
        <span className="max-w-full truncate type-small font-medium text-ink">
          {base}
        </span>
        <span className="text-[11px] text-muted-ink">
          {ext === 'HTML' || ext === 'HTM'
            ? 'HTML page'
            : ext
              ? `${ext} file`
              : 'File'}
        </span>
      </span>
    </>
  );

  const onLabel = page ? () => setOpen(true) : onOpenExternal;

  return (
    <div
      title={name}
      className="group/chip relative flex h-12 max-w-56 shrink-0 items-center gap-2 overflow-hidden rounded-lg border border-hairline bg-surface-soft text-ink"
    >
      {preview ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`View ${name}`}
          className="h-full w-12 cursor-zoom-in"
        >
          <img
            src={preview}
            alt={name}
            className="h-full w-full object-cover"
          />
        </button>
      ) : onLabel ? (
        <button
          type="button"
          onClick={onLabel}
          aria-label={`Open ${name}`}
          className="flex h-full min-w-0 items-center gap-2.5 pr-3.5 pl-2 transition-colors hover:bg-surface"
        >
          {label}
        </button>
      ) : (
        <div className="flex min-w-0 items-center gap-2.5 pr-3.5 pl-2">
          {label}
        </div>
      )}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          title={`Remove ${name}`}
          className="absolute top-0.5 right-0.5 hidden rounded-full bg-ink/70 p-0.5 text-surface group-hover/chip:block focus-visible:block"
        >
          <XIcon size={12} />
        </button>
      )}
      {preview && (
        <Dialog open={open} onOpenChange={setOpen}>
          {open && (
            <ImageViewer name={name} preview={preview} full={full ?? preview} />
          )}
        </Dialog>
      )}
      {!preview && page && (
        <Dialog open={open} onOpenChange={setOpen}>
          {open && (
            <PageViewer
              name={name}
              src={page}
              onOpenExternal={onOpenExternal}
            />
          )}
        </Dialog>
      )}
    </div>
  );
}

/** An HTML page in a sandboxed frame: its scripts run, but it can't reach the app or the network. */
function PageViewer({
  name,
  src,
  onOpenExternal,
}: {
  name: string;
  src: string;
  onOpenExternal?: () => void;
}) {
  return (
    <DialogContent
      showCloseButton={false}
      className="flex h-[calc(100dvh-6rem)] w-[calc(100vw-6rem)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
    >
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-hairline bg-surface-soft pr-2 pl-4">
        <FileIcon size={15} className="shrink-0 text-muted-ink" />
        <DialogTitle className="min-w-0 flex-1 truncate type-small font-medium text-ink">
          {name}
        </DialogTitle>
        {onOpenExternal && (
          <button
            type="button"
            onClick={onOpenExternal}
            className="flex h-7 items-center gap-1.5 rounded-md px-2 type-small text-muted-ink hover:bg-surface hover:text-ink"
          >
            <ExternalLinkIcon size={13} />
            Open in browser
          </button>
        )}
        {onOpenExternal && <div className="mx-1 h-4 w-px bg-hairline" />}
        <DialogClose
          aria-label="Close"
          className="flex size-7 items-center justify-center rounded-md text-muted-ink hover:bg-surface hover:text-ink"
        >
          <XIcon size={15} />
        </DialogClose>
      </div>
      <iframe
        title={name}
        src={src}
        // No allow-same-origin: the page gets an opaque origin, so it can't touch the app.
        sandbox="allow-scripts allow-forms"
        className="min-h-0 flex-1 border-0 bg-white"
      />
    </DialogContent>
  );
}

function ImageViewer({
  name,
  preview,
  full,
}: {
  name: string;
  preview: string;
  full: FullImage;
}) {
  const [src, setSrc] = useState(typeof full === 'string' ? full : preview);
  useEffect(() => {
    if (typeof full === 'string') return;
    let live = true;
    full()
      .then(url => live && url && setSrc(url))
      .catch(() => {});

    return () => {
      live = false;
    };
  }, [full]);

  return (
    <DialogContent
      showCloseButton={false}
      className="w-auto max-w-[calc(100vw-4rem)] gap-2 overflow-visible bg-transparent p-0 shadow-none ring-0 sm:max-w-[calc(100vw-4rem)]"
    >
      <DialogTitle className="sr-only">{name}</DialogTitle>
      <img
        src={src}
        alt={name}
        className="max-h-[calc(100dvh-7rem)] max-w-full rounded-lg object-contain shadow-(--shadow-lg)"
      />
      <p className="truncate text-center type-small text-surface">{name}</p>
    </DialogContent>
  );
}
