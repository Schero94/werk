import {forwardRef, useEffect, useImperativeHandle, useRef} from 'react';

import {linkChipClass, linkLabel} from '@/components/link-chip';
import {cn} from '@/lib/utils';

/** What the message box holds: plain text runs and link chips, which stand for their full URL. */
export type Segment = string | {url: string};

/** The message as sent and stored: each chip becomes its full URL again. */
export function segmentsToText(segments: Segment[]): string {
  return segments.map(s => (typeof s === 'string' ? s : s.url)).join('');
}

/** A paste that is a single URL and nothing else becomes a chip; anything more stays plain text. */
const LONE_URL_RE = /^https?:\/\/[^\s<>"'`]+$/;

const LINK_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';

/** Builds a chip node. It's not editable, so the caret skips it and one Backspace deletes it whole. */
function chipNode(url: string): HTMLElement {
  const chip = document.createElement('span');
  chip.contentEditable = 'false';
  chip.dataset.url = url;
  chip.title = url;
  chip.className = cn(linkChipClass.root, 'mx-px');

  const icon = document.createElement('span');
  icon.className = linkChipClass.icon;
  icon.innerHTML = LINK_ICON_SVG;
  const label = document.createElement('span');
  label.className = linkChipClass.label;
  label.textContent = linkLabel(url);
  const arrow = document.createElement('span');
  arrow.className = cn(linkChipClass.arrow, 'group-hover/chip:hidden');
  arrow.textContent = '↗';
  const remove = document.createElement('span');
  remove.dataset.chipRemove = '';
  remove.title = 'Remove link';
  remove.textContent = '×';
  // Takes the ↗'s place inside the chip on hover, so it's never clipped by the box's scroll edge or drawn over the caret.
  remove.className =
    'hidden size-[1.1em] shrink-0 items-center justify-center self-center rounded-full bg-blue-500/20 text-[12px] leading-none hover:bg-blue-500/35 group-hover/chip:inline-flex';

  chip.append(icon, label, arrow, remove);

  return chip;
}

function render(el: HTMLElement, segments: Segment[]) {
  el.replaceChildren(
    ...segments.map(s =>
      typeof s === 'string' ? document.createTextNode(s) : chipNode(s.url),
    ),
  );
}

/** Reads the box back into segments; line breaks the browser added as elements become newlines. */
function read(el: HTMLElement): Segment[] {
  const out: Segment[] = [];

  const push = (s: Segment) => {
    const prev = out[out.length - 1];
    if (typeof s === 'string' && typeof prev === 'string')
      out[out.length - 1] = prev + s;
    else if (s !== '') out.push(s);
  };

  const walk = (node: Node) => {
    node.childNodes.forEach(child => {
      if (child.nodeType === Node.TEXT_NODE) push(child.textContent ?? '');
      else if (child instanceof HTMLElement) {
        if (child.dataset.url) push({url: child.dataset.url});
        else if (child.tagName === 'BR') push('\n');
        else {
          if (/^(DIV|P)$/.test(child.tagName) && out.length) push('\n');
          walk(child);
        }
      }
    });
  };

  walk(el);
  // A lone trailing <br> is the browser keeping an empty line open, not text.
  const last = out[out.length - 1];
  if (
    typeof last === 'string' &&
    last.endsWith('\n') &&
    el.lastChild?.nodeName === 'BR'
  )
    out[out.length - 1] = last.slice(0, -1) || '';

  return out.filter(s => s !== '');
}

/** Puts nodes where the caret is, replacing any selection, and leaves the caret after them. */
function insertAtCaret(el: HTMLElement, nodes: Node[]) {
  const sel = window.getSelection();
  let range: Range;

  if (
    sel &&
    sel.rangeCount &&
    el.contains(sel.getRangeAt(0).commonAncestorContainer)
  )
    range = sel.getRangeAt(0);
  else {
    range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
  }

  range.deleteContents();
  const frag = document.createDocumentFragment();
  frag.append(...nodes);
  const lastNode = nodes[nodes.length - 1];
  range.insertNode(frag);
  if (lastNode) range.setStartAfter(lastNode);
  range.collapse(true);
  sel?.removeAllRanges();
  sel?.addRange(range);
}

export interface ComposerInputHandle {
  set(segments: Segment[]): void;
  get(): Segment[];
  focus(): void;
}

/**
 * The composer's text box. Rich enough to hold link chips among the text; the DOM is the source of truth while
 * typing and is read back into segments on every change.
 */
export const ComposerInput = forwardRef<
  ComposerInputHandle,
  {
    initial: Segment[];
    disabled: boolean;
    placeholder: string;
    autoFocus?: boolean;
    onChange: (segments: Segment[]) => void;
    onSubmit: () => void;
    onPasteFiles: (files: FileList) => void;
  }
>(function ComposerInput(
  {initial, disabled, placeholder, autoFocus, onChange, onSubmit, onPasteFiles},
  ref,
) {
  const el = useRef<HTMLDivElement>(null);
  const changed = useRef(onChange);
  changed.current = onChange;

  const sync = () => {
    const node = el.current;
    if (!node) return;
    const segments = read(node);
    // Leave it truly empty so the placeholder shows again.
    if (segments.length === 0 && node.childNodes.length) node.replaceChildren();
    changed.current(segments);
  };

  useImperativeHandle(ref, () => ({
    set(segments) {
      if (!el.current) return;
      render(el.current, segments);
      changed.current(read(el.current));
    },
    get: () => (el.current ? read(el.current) : []),
    focus: () => el.current?.focus(),
  }));

  // Filled once per mount; the composer remounts it when another thread's draft is shown.
  useEffect(() => {
    if (el.current) render(el.current, initial);
    if (autoFocus) el.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={el}
      role="textbox"
      tabIndex={disabled ? -1 : 0}
      aria-label="Message"
      aria-multiline
      aria-placeholder={placeholder}
      aria-disabled={disabled}
      data-composer-input=""
      data-placeholder={placeholder}
      contentEditable={disabled ? false : 'plaintext-only'}
      suppressContentEditableWarning
      // Grows with what's typed, from two lines up to about twelve (or 40% of the window), then scrolls.
      className={cn(
        'max-h-[min(40vh,calc(12lh+0.5rem))] min-h-[calc(2lh+0.5rem)] overflow-y-auto py-1 text-[14.5px]/[1.5] whitespace-pre-wrap wrap-break-word text-ink outline-none',
        'empty:before:pointer-events-none empty:before:text-muted-soft empty:before:content-[attr(data-placeholder)]',
        disabled && 'cursor-not-allowed opacity-50',
      )}
      onInput={sync}
      onMouseDown={e => {
        const target = e.target as HTMLElement;
        const chip = target.closest<HTMLElement>('[data-url]');
        if (!chip) return;
        e.preventDefault();
        if (target.closest('[data-chip-remove]')) {
          chip.remove();
          sync();
        } else window.open(chip.dataset.url, '_blank');
      }}
      onPaste={e => {
        e.preventDefault();

        if (e.clipboardData.files.length) {
          onPasteFiles(e.clipboardData.files);

          return;
        }

        const pasted = e.clipboardData.getData('text/plain');
        if (!pasted || !el.current) return;
        const url = pasted.trim();
        if (LONE_URL_RE.test(url)) {
          insertAtCaret(el.current, [
            chipNode(url),
            document.createTextNode(' '),
          ]);

          sync();
        }
        // Plain text goes through the editing command so undo still works; it fires `input`, which syncs.
        else document.execCommand('insertText', false, pasted);
      }}
      onKeyDown={e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault();
          onSubmit();
        }
      }}
    />
  );
});
