import type {FileArtifact} from '@n8n-loop/protocol/host-api/artifacts';
import {cn} from 'cn';
import {ExternalLinkIcon, RotateCwIcon, XIcon} from 'lucide-react';
import {useCallback, useEffect, useRef, useState} from 'react';

import {Markdown} from '@/components/markdown';
import {CodeViewer} from '@/features/changes/lazy-viewers';
import {host, local as localApi} from '@/lib/host';

import {ArtifactIcon, IconButton, KindTag} from './parts';
import type {FileTab} from './use-file-tabs';

const isMarkdown = (path: string) => /\.(md|markdown|mdx)$/i.test(path);

type Rendered = 'rendered' | 'source';

/**
 * A project file open in its own tab: Markdown rendered (or as source), code in the read-only editor, an HTML page
 * live in a sandbox like a preview, an image as itself. It's read when the tab opens and again on Reload.
 */
export function FileView({
  tab,
  active,
  onBack,
  onClose,
}: {
  tab: FileTab;
  active: boolean;
  /** Brings the conversation to the front, leaving the tab open. */
  onBack: () => void;
  /** Absent when the file is shown inside another tab, such as the explorer. */
  onClose?: () => void;
}) {
  const [file, setFile] = useState<FileArtifact | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<Rendered>('rendered');
  const root = useRef<HTMLDivElement>(null);

  const local = localApi();
  const load = useCallback(() => {
    let live = true;
    host.readFile(tab.path).then(
      f => {
        if (!live) return;
        setFile(f);
        setError(null);
      },
      (err: Error) => live && setError(err.message),
    );

    return () => {
      live = false;
    };
  }, [tab.path]);

  useEffect(load, [load]);
  useEffect(() => {
    if (active) root.current?.focus();
  }, [active]);

  const markdown = file?.type === 'text' && isMarkdown(file.relative);

  let body: React.ReactNode = null;

  if (error) {
    body = <Notice>{error}</Notice>;
  } else if (!file) {
    body = null;
  } else if (file.type === 'unsupported') {
    body = <Notice>{file.reason}</Notice>;
  } else if (file.type === 'image') {
    body = (
      <div className="flex size-full items-center justify-center overflow-auto p-6">
        <img
          src={file.url}
          alt={file.relative}
          className="max-h-full max-w-full rounded-[8px] bg-white shadow-(--shadow-md) ring-1 ring-hairline-soft"
        />
      </div>
    );
  } else if (file.type === 'html') {
    body = (
      <div className="size-full px-10 pt-1 pb-4">
        <iframe
          title={file.relative}
          src={file.url}
          // No allow-same-origin: the page gets an opaque origin, so it can't touch the app.
          sandbox="allow-scripts allow-forms"
          className="block size-full rounded-[10px] border-0 bg-white shadow-(--shadow-md) ring-1 ring-hairline-soft"
        />
      </div>
    );
  } else if (file.type === 'pdf') {
    // Unsandboxed, since Chromium won't show its viewer in a sandboxed frame; the PDF itself runs no code.
    body = (
      <div className="size-full px-10 pt-1 pb-4">
        <iframe
          title={file.relative}
          src={file.url}
          className="block size-full rounded-[10px] border-0 bg-surface shadow-(--shadow-md) ring-1 ring-hairline-soft"
        />
      </div>
    );
  } else if (file.type === 'video') {
    body = (
      <div className="flex size-full items-center justify-center p-6">
        <video
          src={file.url}
          controls
          className="max-h-full max-w-full rounded-[8px] bg-black shadow-(--shadow-md)"
        >
          {/* A project file, which comes with no captions. */}
          <track kind="captions" />
        </video>
      </div>
    );
  } else if (file.type === 'audio') {
    body = (
      <div className="flex size-full items-center justify-center p-6">
        <audio src={file.url} controls className="w-full max-w-xl">
          <track kind="captions" />
        </audio>
      </div>
    );
  } else if (markdown && view === 'rendered') {
    body = (
      <div className="size-full overflow-y-auto">
        <article className="mx-auto max-w-3xl px-10 pt-4 pb-16">
          <Markdown text={file.text} />
        </article>
      </div>
    );
  } else {
    body = (
      <div className="size-full overflow-hidden bg-surface">
        <CodeViewer path={file.relative} code={file.text} fill />
      </div>
    );
  }

  return (
    <div
      ref={root}
      tabIndex={-1}
      role="tabpanel"
      aria-label={tab.title}
      onKeyDown={e => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        onBack();
      }}
      className="absolute inset-0 flex flex-col bg-surface-soft outline-none"
    >
      <div className="flex items-center gap-3 px-4 py-2">
        <ArtifactIcon kind="file" className="text-muted-ink" />
        <span
          className="min-w-0 truncate type-small font-medium text-ink"
          title={file ? `${file.folder}/${file.relative}` : undefined}
        >
          {file?.relative ?? tab.path}
        </span>
        <KindTag kind="file" />
        <span className="flex-1" />
        {markdown && (
          <div className="grid grid-cols-2 rounded-(--radius-sm) bg-surface-card p-0.5">
            {(['rendered', 'source'] as const).map(v => (
              <button
                key={v}
                type="button"
                aria-pressed={v === view}
                onClick={() => setView(v)}
                className={cn(
                  'cursor-pointer rounded-[calc(var(--radius-sm)-2px)] px-2 type-caption leading-6 transition-colors',
                  v === view
                    ? 'bg-surface font-medium text-ink shadow-(--shadow-sm)'
                    : 'text-muted-ink hover:text-ink',
                )}
              >
                {v === 'rendered' ? 'Preview' : 'Source'}
              </button>
            ))}
          </div>
        )}
        <IconButton label="Reload" onClick={load} className="size-7">
          <RotateCwIcon size={14} />
        </IconButton>
        {local && (
          <IconButton
            label="Open in default app"
            onClick={() =>
              void local
                .openFile(tab.path, 'default')
                .catch((err: Error) => console.error(err.message))
            }
            className="size-7"
          >
            <ExternalLinkIcon size={14} />
          </IconButton>
        )}
        {onClose && (
          <IconButton label="Close tab" onClick={onClose} className="size-7">
            <XIcon size={15} />
          </IconButton>
        )}
      </div>
      <div className="relative min-h-0 flex-1">{body}</div>
    </div>
  );
}

/** The tab the file explorer opens before a file is picked: it says what to do, and the picked file takes its place. */
export function PickFileView({
  active,
  onBack,
}: {
  active: boolean;
  /** Brings the conversation to the front, leaving the tab open. */
  onBack: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) root.current?.focus();
  }, [active]);

  return (
    <div
      ref={root}
      tabIndex={-1}
      role="tabpanel"
      aria-label="Pick a file"
      onKeyDown={e => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        onBack();
      }}
      className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-surface-soft p-6 text-center outline-none"
    >
      <ArtifactIcon kind="explorer" size={20} className="text-muted-soft" />
      <p className="type-small font-medium text-ink">
        Pick a file in the explorer
      </p>
      <p className="type-caption text-muted-ink">It opens here.</p>
    </div>
  );
}

function Notice({children}: {children: React.ReactNode}) {
  return (
    <div className="flex size-full items-center justify-center p-6 text-center type-small text-muted-ink">
      {children}
    </div>
  );
}
