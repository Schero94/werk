import {useCallback, useEffect, useRef, useState} from 'react';

import {AttachmentChip} from '@/components/attachment-chip';
import {ArrowUpIcon, PaperclipIcon, StopIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';
import {Textarea} from '@/components/ui/textarea';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

import type {Attachments, PendingAttachment} from './use-attachments';

/** The strip under the transcript that holds the composer, or an error in its place. */
export function ComposerDock({
  className,
  ...props
}: React.ComponentProps<'div'>) {
  // The page above always reserves its scrollbar's width, so the dock reserves it too and both centre alike.
  return (
    <div className="w-full shrink-0 overflow-hidden [scrollbar-gutter:stable]">
      <div
        className={cn(
          'mx-auto flex w-full max-w-(--content-width) flex-col gap-2 px-6 pt-2 pb-4',
          className,
        )}
        {...props}
      />
    </div>
  );
}

/**
 * A file waiting to be sent. An HTML page is handed to main, which serves it sandboxed like a sent one, so it can be
 * viewed with its scripts running before it's stored.
 */
function PendingChip({
  attachment,
  onRemove,
}: {
  attachment: PendingAttachment;
  onRemove: () => void;
}) {
  const {file} = attachment;
  const isPage = file.type === 'text/html' || /\.html?$/i.test(file.name);
  const [page, setPage] = useState<string>();
  useEffect(() => {
    if (!isPage) return;
    let live = true;
    file
      .text()
      .then(html => host.stagePendingPage(html))
      .then(url => live && setPage(url))
      .catch(() => {});

    return () => {
      live = false;
    };
  }, [file, isPage]);

  return (
    <AttachmentChip
      name={file.name || 'Pasted image'}
      preview={attachment.preview}
      page={page}
      onRemove={onRemove}
    />
  );
}

/** Unsent text per thread, so switching threads and back keeps what was typed. */
const textDrafts = new Map<string, string>();

export function Composer({
  draftKey,
  disabled,
  running,
  sending = false,
  restored,
  onRestored,
  attachments,
  onSend,
  onQueue,
  onStop,
  left,
  above,
  right,
  below,
  docked = true,
  awaiting = null,
}: {
  /** Which thread's draft the box shows; each keeps its own unsent text. */
  draftKey: string;
  disabled: boolean;
  running: boolean;
  /** A message is on its way to starting a turn; stopping then brings it back into the box. */
  sending?: boolean;
  /** A message the user stopped before the agent did anything, to put back in the box; taken once, then `onRestored`. */
  restored?: {text: string; files: PendingAttachment[]} | null;
  onRestored?: () => void;
  /** Files to send with the message; the composer adds pasted and picked files to them. */
  attachments: Attachments;
  onSend: (text: string, attachments: PendingAttachment[]) => void;
  /** Takes a message sent while the agent works, to go out after it; without it, sending waits for the agent. */
  onQueue?: (text: string, attachments: PendingAttachment[]) => void;
  onStop: () => void;
  /** Controls in the bottom-left of the composer, e.g. model and policy. */
  left?: React.ReactNode;
  /** Shown directly above the text box, e.g. context usage. */
  above?: React.ReactNode;
  /** Status shown just before the send button, e.g. the context ring. */
  right?: React.ReactNode;
  /** Shown under the box, e.g. where the thread works. */
  below?: React.ReactNode;
  /** False when the composer sits in the page instead of the bottom dock. */
  docked?: boolean;
  /** What the agent is stopped on in the transcript, waiting for the user; changes the hint in the box. */
  awaiting?: 'answers' | 'approval' | null;
}) {
  const [draft, setDraft] = useState(() => ({
    key: draftKey,
    text: textDrafts.get(draftKey) ?? '',
  }));

  // Another thread opened: show its draft instead.
  if (draft.key !== draftKey)
    setDraft({key: draftKey, text: textDrafts.get(draftKey) ?? ''});
  const text =
    draft.key === draftKey ? draft.text : (textDrafts.get(draftKey) ?? '');

  const setText = useCallback(
    (next: string | ((current: string) => string)) =>
      setDraft(d => {
        const value = typeof next === 'function' ? next(d.text) : next;
        if (value) textDrafts.set(d.key, value);
        else textDrafts.delete(d.key);

        return {key: d.key, text: value};
      }),
    [],
  );

  const picker = useRef<HTMLInputElement>(null);
  const canSend = Boolean(text.trim() || attachments.items.length);
  const queueing = running && onQueue !== undefined;

  const submit = () => {
    if (!canSend || disabled || (running && !onQueue)) return;
    if (running) onQueue?.(text.trim(), attachments.items);
    else onSend(text.trim(), attachments.items);
    setText('');
    attachments.clear();
  };

  // Put a stopped message back, ahead of anything typed since.
  const {add} = attachments;
  useEffect(() => {
    if (!restored) return;
    setText(current =>
      current.trim() ? `${restored.text}\n${current}` : restored.text,
    );

    if (restored.files.length) add(restored.files.map(a => a.file));
    onRestored?.();
  }, [restored, onRestored, add, setText]);

  const Stack = docked ? ComposerDock : 'div';

  return (
    <Stack className={docked ? undefined : 'flex flex-col gap-2.5'}>
      {above}
      <div
        className={cn(
          // Relative so it sits over anything above that tucks under its top edge, like the changes bar.
          'relative flex flex-col gap-1 rounded-[16px] border border-hairline bg-surface pt-3 pr-3 pb-2 pl-4 shadow-(--shadow-md) transition-[border-color,box-shadow] duration-(--duration-fast) ease-(--ease-out) has-[textarea:focus]:border-hairline-strong/30',
          disabled && 'bg-surface-soft shadow-none',
        )}
      >
        {attachments.items.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {attachments.items.map(a => (
              <PendingChip
                key={a.key}
                attachment={a}
                onRemove={() => attachments.remove(a.key)}
              />
            ))}
          </div>
        )}
        <Textarea
          // Grows with what's typed, from two lines up to about twelve (or 40% of the window), then scrolls.
          className="field-sizing-content max-h-[min(40vh,calc(12lh+0.5rem))] min-h-[calc(2lh+0.5rem)] resize-none border-0 px-0 py-1 text-[14.5px]/[1.5] text-ink placeholder:text-muted-soft focus-visible:ring-0 disabled:bg-transparent md:text-[14.5px]/[calc(1.25/0.875)]"
          value={text}
          autoFocus={!docked}
          disabled={disabled}
          placeholder={
            disabled
              ? 'Starting the agent…'
              : queueing && awaiting
                ? `${awaiting === 'answers' ? 'Answer the questions above' : 'Respond above'}, or queue a message for later…`
                : queueing
                  ? 'Queue a message for when the agent is done…'
                  : docked
                    ? 'Describe a task…'
                    : 'What should we work on?'
          }
          rows={2}
          onChange={e => setText(e.target.value)}
          onPaste={e => {
            if (e.clipboardData.files.length === 0) return;
            e.preventDefault();
            attachments.add(e.clipboardData.files);
          }}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <div className="flex items-center justify-between gap-2">
          {/* Pulled left so the chips' text lines up with the textarea. */}
          <div className="-ml-2 flex shrink-0 items-center gap-0">
            <Button
              variant="ghost"
              size="icon-sm"
              className="rounded-full text-muted-ink"
              onClick={() => picker.current?.click()}
              disabled={disabled}
              title="Attach files"
            >
              <PaperclipIcon />
            </Button>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              onChange={e => {
                if (e.target.files) attachments.add(e.target.files);
                e.target.value = '';
              }}
            />
            {left}
          </div>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
            {right}
            {/* While the agent works, typing something brings back the send button, which queues it. */}
            {(!running || (queueing && canSend)) && (
              <Button
                size="icon-sm"
                className={cn(
                  'rounded-full transition-colors duration-(--duration-fast) disabled:opacity-100',
                  // Neutral until there's something to send, so the empty state doesn't look broken.
                  canSend && !disabled
                    ? 'bg-accent-3 text-on-accent-3 hover:bg-accent-3 active:bg-accent-3'
                    : 'border border-hairline bg-surface-soft text-muted-soft',
                )}
                onClick={submit}
                disabled={disabled || !canSend}
                title={running ? 'Queue (Enter)' : 'Send (Enter)'}
              >
                <ArrowUpIcon />
              </Button>
            )}
            {(running || sending) && (
              <Button
                size="icon-sm"
                className="rounded-full"
                onClick={onStop}
                title="Stop"
              >
                <StopIcon size={18} />
              </Button>
            )}
          </div>
        </div>
      </div>
      {below}
    </Stack>
  );
}
