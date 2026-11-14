import type {SkillInfo} from '@n8n-loop/protocol';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';

import {
  copyWithUrls,
  linkChipClass,
  linkLabel,
  useChipSelection,
} from '@/components/link-chip';
import {cn} from '@/lib/utils';

import {matchSkills, SkillPicker} from './skill-picker';

/** What the message box holds: plain text runs and link chips, which stand for their full URL. */
export type Segment = string | {url: string};

/** The message as sent and stored: each chip becomes its full URL again. */
export function segmentsToText(segments: Segment[]): string {
  return segments.map(s => (typeof s === 'string' ? s : s.url)).join('');
}

/** A paste that is a single URL and nothing else becomes a chip; anything more stays plain text. */
const LONE_URL_RE = /^https?:\/\/[^\s<>"'`]+$/;

/** A URL standing on its own between spaces or line breaks, as a chip leaves it in the text. */
const STANDALONE_URL_RE = /(?<=^|\s)https?:\/\/[^\s<>"'`]+(?=\s|$)/g;

/** Saved text back into segments: each URL standing on its own becomes a chip again. */
export function textToSegments(text: string): Segment[] {
  const out: Segment[] = [];
  let at = 0;

  for (const m of text.matchAll(STANDALONE_URL_RE)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push({url: m[0]});
    at = m.index + m[0].length;
  }

  if (at < text.length) out.push(text.slice(at));

  return out;
}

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

/** A `/` at the start of a word, typed up to the caret: the skills search. */
interface Slash {
  /** Covers the `/` and the query, so a pick replaces both. */
  range: Range;
  query: string;
  /** Where the `/` is, so Esc keeps the picker shut for that one. */
  node: Node;
  offset: number;
}

/** The `/word` right before a collapsed caret, if it starts a word. */
function slashBeforeCaret(el: HTMLElement): Slash | null {
  const sel = window.getSelection();
  if (!sel?.rangeCount || !sel.isCollapsed) return null;
  const {startContainer: node, startOffset: end} = sel.getRangeAt(0);
  if (node.nodeType !== Node.TEXT_NODE || !el.contains(node)) return null;
  const m = /(?:^|\s)\/([^\s/]*)$/.exec((node.textContent ?? '').slice(0, end));

  if (!m) return null;
  const query = m[1] ?? '';
  const offset = end - query.length - 1;
  const range = document.createRange();
  range.setStart(node, offset);
  range.setEnd(node, end);

  return {range, query, node, offset};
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
    /** What Enter does; without it, Enter starts a new line like Shift+Enter. */
    onSubmit?: () => void;
    onPasteFiles: (files: FileList) => void;
    /** What a screen reader calls the box. */
    label?: string;
    /** Taller boxes for longer writing, e.g. an automation's instructions. */
    minLines?: 2 | 4;
    /** Offered in a picker when `/` is typed at the start of a word. */
    skills?: SkillInfo[];
  }
>(function ComposerInput(
  {
    initial,
    disabled,
    placeholder,
    autoFocus,
    onChange,
    onSubmit,
    onPasteFiles,
    skills,
    label = 'Message',
    minLines = 2,
  },
  ref,
) {
  const el = useRef<HTMLDivElement>(null);
  const changed = useRef(onChange);
  useChipSelection(el);
  changed.current = onChange;

  /** The `/query` being typed, while the skills picker is open for it. */
  const [slash, setSlash] = useState<Slash | null>(null);
  const [active, setActive] = useState(0);
  /** The `/` the picker was closed for with Esc or a click away; it stays shut until another `/`. */
  const dismissed = useRef<{node: Node; offset: number} | null>(null);
  const matches = slash && skills ? matchSkills(skills, slash.query) : [];
  const at = Math.max(0, Math.min(active, matches.length - 1));

  /** Opens, updates or closes the picker from the text before the caret. */
  const detect = () => {
    const node = el.current;
    const found = node && skills?.length ? slashBeforeCaret(node) : null;
    const shut =
      found &&
      dismissed.current?.node === found.node &&
      dismissed.current.offset === found.offset;

    const next = found && !shut ? found : null;
    setSlash(prev => {
      if (next?.query !== prev?.query) setActive(0);

      return next;
    });
  };

  const sync = () => {
    const node = el.current;
    if (!node) return;
    const segments = read(node);
    // Leave it truly empty so the placeholder shows again.
    if (segments.length === 0 && node.childNodes.length) node.replaceChildren();
    changed.current(segments);
    detect();
  };

  /** Replaces the typed `/query` with the skill, through the editing command so undo works. */
  const pick = (skill: SkillInfo) => {
    const node = el.current;
    if (!slash || !node) return;
    setSlash(null);
    node.focus();
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(slash.range);
    document.execCommand('insertText', false, `/${skill.name} `);
  };

  const dismiss = () => {
    if (slash) dismissed.current = {node: slash.node, offset: slash.offset};
    setSlash(null);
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
    <>
      {skills && slash && (
        <SkillPicker
          // The composer box, so the picker lines up with its left edge.
          anchor={el.current?.parentElement ?? null}
          skills={skills}
          matches={matches}
          active={at}
          onActive={setActive}
          onPick={pick}
          onDismiss={dismiss}
        />
      )}
      <div
        ref={el}
        role="textbox"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-multiline
        aria-placeholder={placeholder}
        aria-disabled={disabled}
        data-composer-input=""
        data-placeholder={placeholder}
        contentEditable={disabled ? false : 'plaintext-only'}
        suppressContentEditableWarning
        // Grows with what's typed, from two lines up to about twelve (or 40% of the window), then scrolls.
        className={cn(
          'max-h-[min(40vh,calc(12lh+0.5rem))] overflow-y-auto',
          minLines === 4
            ? 'min-h-[calc(4lh+0.5rem)]'
            : 'min-h-[calc(2lh+0.5rem)]',
          ' py-1 text-[14.5px]/[1.5] whitespace-pre-wrap wrap-break-word text-ink outline-none',
          'empty:before:pointer-events-none empty:before:text-muted-soft empty:before:content-[attr(data-placeholder)]',
          disabled && 'cursor-not-allowed opacity-50',
        )}
        onInput={sync}
        // Moving the caret in or out of a `/word` opens or closes the picker.
        onKeyUp={e => {
          const moves = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
          // Up and down move through the list while it's open.
          if (!slash) moves.push('ArrowUp', 'ArrowDown');
          if (moves.includes(e.key)) detect();
        }}
        onClick={detect}
        onBlur={() => setSlash(null)}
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
        // Chips copy and cut as their full URL, so pasting one back makes a chip again.
        onCopy={copyWithUrls}
        onCut={e => {
          if (copyWithUrls(e)) document.execCommand('delete');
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
          if (e.nativeEvent.isComposing) return;

          if (slash) {
            if (
              (e.key === 'ArrowDown' || e.key === 'ArrowUp') &&
              matches.length
            ) {
              e.preventDefault();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setActive((at + step + matches.length) % matches.length);

              return;
            }

            const selected = matches[at];

            if ((e.key === 'Enter' || e.key === 'Tab') && selected) {
              e.preventDefault();
              pick(selected);

              return;
            }

            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              dismiss();

              return;
            }
          }

          if (e.key === 'Enter' && !e.shiftKey && onSubmit) {
            e.preventDefault();
            onSubmit();
          }
        }}
      />
    </>
  );
});
