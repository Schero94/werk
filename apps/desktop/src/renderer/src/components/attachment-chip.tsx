import { useEffect, useState } from "react";
import { FileIcon, XIcon } from "@/components/icons";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

/** The full-size image, or a way to load it when the thumbnail is only a small preview. */
type FullImage = string | (() => Promise<string | null>);

/**
 * An attached file: a thumbnail for images that have one, otherwise its name.
 * Clicking a thumbnail opens the image in a larger viewer.
 */
export function AttachmentChip({
  name,
  preview,
  full,
  onRemove,
}: {
  name: string;
  preview?: string | null;
  /** Defaults to the preview itself. */
  full?: FullImage;
  onRemove?: () => void;
}) {
  const [open, setOpen] = useState(false);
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
          <img src={preview} alt={name} className="h-full w-full object-cover" />
        </button>
      ) : (
        <div className="flex min-w-0 items-center gap-2 px-3">
          <FileIcon size={16} className="shrink-0 text-muted-ink" />
          <span className="truncate type-small">{name}</span>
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
          {open && <ImageViewer name={name} preview={preview} full={full ?? preview} />}
        </Dialog>
      )}
    </div>
  );
}

function ImageViewer({ name, preview, full }: { name: string; preview: string; full: FullImage }) {
  const [src, setSrc] = useState(typeof full === "string" ? full : preview);
  useEffect(() => {
    if (typeof full === "string") return;
    let live = true;
    full()
      .then((url) => live && url && setSrc(url))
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
