import type {MessageWhileRunning, SkillInfo} from '@n8n-loop/protocol';
import {useCallback, useEffect, useRef, useState} from 'react';

import {AttachmentChip} from '@/components/attachment-chip';
import {ArrowUpIcon, PaperclipIcon, StopIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

import {
  ComposerInput,
  type ComposerInputHandle,
  type Segment,
  segmentsToText,
} from './composer-input';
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
export function PendingChip({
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

/** What sending does while the agent works, per the user's setting: the box's hint and the send button's title. */
const WHILE_RUNNING: Record<
  MessageWhileRunning,
  {placeholder: string; later: string; title: string}
> = {
  steer: {
    placeholder: 'Steer the agent while it works…',
    later: 'or steer the agent',
    title: 'Steer (Enter)',
  },
  queue: {
    placeholder: 'Queue a message for when the agent is done…',
    later: 'or queue a message for later',
    title: 'Queue (Enter)',
  },
  interrupt: {
    placeholder: 'Interrupt the agent with a new message…',
    later: 'or interrupt with a new message',
    title: 'Interrupt (Enter)',
  },
};

/** Unsent text per thread (with its link chips), so switching threads and back keeps what was typed. */
const textDrafts = new Map<string, Segment[]>();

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
  focusOnMount = !docked,
  awaiting = null,
  whileRunning = 'steer',
  skills,
}: {
  /** What a message sent while the agent works does, so the hints say so. */
  whileRunning?: MessageWhileRunning;
  /** Skills offered when the user types `/`. */
  skills?: SkillInfo[];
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
  /** Focus the box when it mounts; defaults to true only when not docked. */
  focusOnMount?: boolean;
  /** What the agent is stopped on in the transcript, waiting for the user; changes the hint in the box. */
  awaiting?: 'answers' | 'approval' | null;
}) {
  const [draft, setDraft] = useState(() => ({
    key: draftKey,
    segments: textDrafts.get(draftKey) ?? [],
  }));

  // Another thread opened: show its draft instead (the input remounts on the key).
  if (draft.key !== draftKey)
    setDraft({key: draftKey, segments: textDrafts.get(draftKey) ?? []});
  const segments =
    draft.key === draftKey ? draft.segments : (textDrafts.get(draftKey) ?? []);

  // Chips are only how links are shown: the full URL is what's sent.
  const text = segmentsToText(segments);

  const onInputChange = useCallback(
    (next: Segment[]) =>
      setDraft(d => {
        if (next.length) textDrafts.set(d.key, next);
        else textDrafts.delete(d.key);

        return {key: d.key, segments: next};
      }),
    [],
  );

  const input = useRef<ComposerInputHandle>(null);
  const picker = useRef<HTMLInputElement>(null);
  const canSend = Boolean(text.trim() || attachments.items.length);
  const queueing = running && onQueue !== undefined;
  const mode = WHILE_RUNNING[whileRunning];

  const submit = () => {
    if (!canSend || disabled || (running && !onQueue)) return;
    if (running) onQueue?.(text.trim(), attachments.items);
    else onSend(text.trim(), attachments.items);
    input.current?.set([]);
    attachments.clear();
  };

  // Put a stopped message back, ahead of anything typed since.
  const {add} = attachments;
  useEffect(() => {
    if (!restored) return;
    const current = input.current?.get() ?? [];
    input.current?.set(
      segmentsToText(current).trim()
        ? [`${restored.text}\n`, ...current]
        : [restored.text],
    );

    if (restored.files.length) add(restored.files.map(a => a.file));
    onRestored?.();
  }, [restored, onRestored, add]);

  const Stack = docked ? ComposerDock : 'div';

  return (
    <Stack className={docked ? undefined : 'flex flex-col gap-2.5'}>
      {above}
      <div
        className={cn(
          // Relative so it sits over anything above that tucks under its top edge, like the changes bar.
          'relative flex flex-col gap-1 rounded-[16px] border border-hairline bg-surface pt-3 pr-3 pb-2 pl-4 shadow-(--shadow-md) transition-[border-color,box-shadow] duration-(--duration-fast) ease-(--ease-out) has-[[data-composer-input]:focus]:border-hairline-strong/30',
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
        <ComposerInput
          key={draftKey}
          ref={input}
          initial={segments}
          autoFocus={focusOnMount}
          disabled={disabled}
          placeholder={
            disabled
              ? 'Starting the agent…'
              : queueing && awaiting
                ? `${awaiting === 'answers' ? 'Answer the questions above' : 'Respond above'}, ${mode.later}…`
                : queueing
                  ? mode.placeholder
                  : 'Describe a task…'
          }
          onChange={onInputChange}
          onSubmit={submit}
          onPasteFiles={files => attachments.add(files)}
          skills={skills}
        />
        <div className="flex items-center justify-between gap-2">
          {/* Pulled left so the chips' text lines up with the text box. */}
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
                title={running ? mode.title : 'Send (Enter)'}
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
