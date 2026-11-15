import type {SkillInfo} from '@n8n-loop/protocol';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';

import {
  linkChipClass,
  linkLabel,
  useChipSelection,
} from '@/components/link-chip';
import {cn} from '@/lib/utils';

import {
  History,
  placeCaret,
  readCaret,
  type Snapshot,
} from './composer-history';
import {matchSkills, SkillPicker} from './skill-picker';

/**
 * What the message box holds: plain text runs, link chips, which stand for their full URL, and image chips, which
 * stand for an attached image by its attachment key.
 */
export type Segment = string | {url: string} | {image: string};

/** An attached image a chip in the box can point at; chips are numbered by its place in this list. */
export interface ImageRef {
  key: string;
  preview?: string;
}

/** How an image chip reads in text, e.g. `[Image 2]`, from its place among the attached images. */
export function imageLabel(images: readonly ImageRef[], key: string): string {
  const at = images.findIndex(i => i.key === key);

  return at < 0 ? '' : `[Image ${at + 1}]`;
}

/** The message as sent and stored: each link chip becomes its full URL again, each image chip its `[Image n]`. */
export function segmentsToText(
  segments: Segment[],
  images: readonly ImageRef[] = [],
): string {
  return segments
    .map(s => {
      if (typeof s === 'string') return s;

      return 'url' in s ? s.url : imageLabel(images, s.image);
    })
    .join('');
}

/** The `[Image n]` written for each image chip, read back into chips for the given image keys, in order. */
export function imageTokensToSegments(
  text: string,
  keys: readonly string[],
): Segment[] {
  const out: Segment[] = [];
  let at = 0;

  for (const m of text.matchAll(/\[Image (\d+)\]/g)) {
    const key = keys[Number(m[1]) - 1];
    if (!key) continue;
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push({image: key});
    at = m.index + m[0].length;
  }

  if (at < text.length) out.push(text.slice(at));

  return out;
}

/** Clipboard type holding the copied segments, so image chips paste back as chips in the composer. */
const SEGMENTS_MIME = 'application/x-n8n-loop-segments';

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

/**
 * Builds an image chip: the image's thumbnail and its label, e.g. `Image 2`. The label and thumbnail are filled in by
 * `refreshImageChips`, since both follow the attached images.
 */
function imageChipNode(key: string): HTMLElement {
  const chip = document.createElement('span');
  chip.contentEditable = 'false';
  chip.dataset.imageKey = key;
  chip.className =
    'mx-px inline cursor-default rounded-[6px] box-decoration-clone bg-ink/[0.06] py-px pr-1.5 pl-[3px] align-baseline text-ink transition-colors duration-(--duration-fast) selection:bg-transparent hover:bg-ink/10 data-selected:bg-(--color-selection)';

  const img = document.createElement('img');
  img.alt = '';
  img.className =
    'mr-1 inline-block size-[15px] -translate-y-px rounded-[3px] bg-ink/10 object-cover align-middle ring-1 ring-hairline';

  chip.append(img, document.createElement('span'));

  return chip;
}

const IMAGE_CHIP = '[data-image-key]';
const NO_IMAGES: readonly ImageRef[] = [];

/**
 * Brings the image chips in line with the attached images: renumbers them and sets their thumbnails, and takes out
 * the chips of images no longer attached. True when a chip was taken out.
 */
function refreshImageChips(el: HTMLElement, images: readonly ImageRef[]) {
  let removed = false;

  for (const chip of el.querySelectorAll<HTMLElement>(IMAGE_CHIP)) {
    const at = images.findIndex(i => i.key === chip.dataset.imageKey);

    if (at < 0) {
      // Don't leave two spaces where the chip was.
      const next = chip.nextSibling;
      const prev = chip.previousSibling;
      if (
        next?.nodeType === Node.TEXT_NODE &&
        next.textContent?.startsWith(' ') &&
        (!prev || /\s$/.test(prev.textContent ?? ''))
      )
        next.textContent = next.textContent.slice(1);
      chip.remove();
      removed = true;
      continue;
    }

    const img = chip.querySelector('img');
    const preview = images[at]?.preview;
    if (img && preview && img.getAttribute('src') !== preview)
      img.src = preview;
    const label = chip.lastElementChild;
    if (label && label.textContent !== `Image ${at + 1}`)
      label.textContent = `Image ${at + 1}`;
  }

  return removed;
}

const isImage = (s: Segment): s is {image: string} =>
  typeof s !== 'string' && 'image' in s;

const chipCount = (segments: Segment[]) =>
  segments.filter(s => typeof s !== 'string').length;

/** Two lists of segments hold the same thing. */
function sameSegments(a: Segment[], b: Segment[]): boolean {
  return (
    a.length === b.length &&
    a.every((s, i) => JSON.stringify(s) === JSON.stringify(b[i]))
  );
}

/** Takes out the image chips whose image isn't attached, as `refreshImageChips` does to the box. */
function dropImages(
  segments: Segment[],
  images: readonly ImageRef[],
): Segment[] {
  const out: Segment[] = [];
  const list = [...segments];

  list.forEach((s, i) => {
    if (isImage(s) && !images.some(img => img.key === s.image)) {
      const next = list[i + 1];
      const prev = out[out.length - 1];
      // Don't leave two spaces where the chip was.
      if (
        typeof next === 'string' &&
        next.startsWith(' ') &&
        (prev === undefined || (typeof prev === 'string' && /\s$/.test(prev)))
      )
        list[i + 1] = next.slice(1);

      return;
    }

    const prev = out[out.length - 1];
    if (typeof s === 'string' && typeof prev === 'string')
      out[out.length - 1] = prev + s;
    else out.push(s);
  });

  return out.filter(s => s !== '');
}

function segmentNode(s: Segment): Node {
  if (typeof s === 'string') return document.createTextNode(s);

  return 'url' in s ? chipNode(s.url) : imageChipNode(s.image);
}

function render(el: HTMLElement, segments: Segment[]) {
  el.replaceChildren(...segments.map(segmentNode));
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
        else if (child.dataset.imageKey) push({image: child.dataset.imageKey});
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

  wholeChips(el, range);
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

/** Widens a range whose edge is inside a chip to take in the whole chip, so a chip is never cut in half. */
function wholeChips(el: HTMLElement, range: Range) {
  const chipOf = (n: Node) => {
    const chip = (n instanceof HTMLElement ? n : n.parentElement)?.closest(
      `[data-url], ${IMAGE_CHIP}`,
    );

    return chip && chip !== el && el.contains(chip) ? chip : null;
  };

  const start = chipOf(range.startContainer);
  if (start) range.setStartBefore(start);
  const end = chipOf(range.endContainer);
  if (end) range.setEndAfter(end);
}

/** Deletes the selection inside `el`, chips whole. */
function deleteSelection(el: HTMLElement) {
  const sel = window.getSelection();
  if (!sel?.rangeCount) return;
  const range = sel.getRangeAt(0);
  if (!el.contains(range.commonAncestorContainer)) return;
  wholeChips(el, range);
  range.deleteContents();
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

/** The text right before a collapsed caret inside `el`, to tell whether a chip put there needs a space first. */
function textBeforeCaret(el: HTMLElement): string {
  const sel = window.getSelection();
  if (!sel?.rangeCount) return '';
  const range = sel.getRangeAt(0);
  if (!el.contains(range.startContainer)) return el.textContent ?? '';
  const before = document.createRange();
  before.selectNodeContents(el);
  before.setEnd(range.startContainer, range.startOffset);

  return before.toString();
}

/** The selection inside `root` as segments, chips whole even when its edge cuts one; null when nothing is selected. */
function selectedSegments(root: HTMLElement): Segment[] | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0)
    return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;

  const common = range.commonAncestorContainer;
  const inside = (
    common instanceof HTMLElement ? common : common.parentElement
  )?.closest<HTMLElement>(`[data-url], ${IMAGE_CHIP}`);

  const holder = document.createElement('div');
  holder.append(
    inside && inside !== root ? inside.cloneNode(true) : range.cloneContents(),
  );

  return read(holder);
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
  /** Puts a chip for each image where the caret is, or at the end when the box isn't being typed in. */
  insertImages(keys: string[]): void;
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
    /** The attached images, which image chips point at; a chip whose image goes is taken out. */
    images?: readonly ImageRef[];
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
    images = NO_IMAGES,
    label = 'Message',
    minLines = 2,
  },
  ref,
) {
  const el = useRef<HTMLDivElement>(null);
  const changed = useRef(onChange);
  useChipSelection(el, IMAGE_CHIP);
  changed.current = onChange;
  const imagesRef = useRef(images);
  imagesRef.current = images;
  /**
   * The box's own undo history. The browser's can't be used: it doesn't know about chips put in or taken out by
   * hand, so undoing after one replays its edits against the wrong text.
   */
  const [history] = useState(
    () => new History<Segment>({segments: initial, caret: null}, sameSegments),
  );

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

  /**
   * Reads the box after an edit and records it for undo. `kind` is the edit's input type, or a name for the box's own
   * edits; `data` the text typed, so a space can end an undo step.
   */
  const sync = (kind: string, data?: string | null) => {
    const node = el.current;
    if (!node) return;
    const segments = read(node);
    // Leave it truly empty so the placeholder shows again.
    if (segments.length === 0 && node.childNodes.length) node.replaceChildren();
    const h = history;
    // Deleting a chip is its own undo step, not part of the run of Backspaces around it.
    const chips = chipCount(segments) !== chipCount(h.now.segments);
    h.record(
      {segments, caret: readCaret(node)},
      chips ? `${kind}:chip` : kind,
      data,
    );

    keepUndoEnabled();
    changed.current(segments);
    detect();
  };

  /** Set while the box makes an edit of its own that isn't the user's, so it isn't read as one. */
  const muted = useRef(false);

  /**
   * The Edit menu's Undo only reaches the box while the browser has something of its own to undo, and edits the box
   * makes by hand (chips, pastes, cuts) don't count. When that leaves it with nothing, type a space and take it out
   * again, which the browser records, so the menu's Undo still comes through and the box's history answers it.
   */
  const keepUndoEnabled = () => {
    const node = el.current;
    const sel = window.getSelection();
    if (
      !node ||
      !history.canUndo ||
      document.queryCommandEnabled('undo') ||
      document.activeElement !== node ||
      !sel?.isCollapsed
    )
      return;
    muted.current = true;

    try {
      document.execCommand('insertText', false, ' ');
      document.execCommand('delete');
    } finally {
      muted.current = false;
    }
  };

  /**
   * Before the box is drawn again from its history: makes sure the Edit menu's Undo and Redo both still come through
   * while the history has steps either way, the same way as `keepUndoEnabled`. Leaves a stray space behind, which
   * drawing the box again takes away.
   */
  const keepUndoRedoEnabled = (node: HTMLElement) => {
    const h = history;
    if (
      (!h.canUndo || document.queryCommandEnabled('undo')) &&
      (!h.canRedo || document.queryCommandEnabled('redo'))
    )
      return;
    placeCaret(node, null);
    muted.current = true;

    try {
      for (let i = 0; i < 2; i++) {
        document.execCommand('insertText', false, ' ');
        document.execCommand('delete');
      }

      document.execCommand('undo');
    } finally {
      muted.current = false;
    }
  };

  /** Puts the box back to a step from its history. */
  const restore = (step: Snapshot<Segment> | null) => {
    const node = el.current;
    if (!node || !step) return;
    node.focus();
    keepUndoRedoEnabled(node);
    render(node, step.segments);
    refreshImageChips(node, imagesRef.current);
    placeCaret(node, step.caret);
    changed.current(read(node));
    detect();
  };

  const undo = () => restore(history.undo());
  const redo = () => restore(history.redo());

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
      const now = read(el.current);
      // Something else filled the box, e.g. it was cleared after sending: undo starts over from here.
      history.reset({segments: now, caret: null});
      changed.current(now);
    },
    get: () => (el.current ? read(el.current) : []),
    focus: () => el.current?.focus(),
    insertImages(keys) {
      const node = el.current;
      if (!node || !keys.length) return;
      const nodes: Node[] = [];
      const before = textBeforeCaret(node);
      if (before && !/\s$/.test(before))
        nodes.push(document.createTextNode(' '));
      for (const key of keys)
        nodes.push(imageChipNode(key), document.createTextNode(' '));
      insertAtCaret(node, nodes);
      refreshImageChips(node, imagesRef.current);
      sync('insertImage');
    },
  }));

  // Filled once per mount; the composer remounts it when another thread's draft is shown.
  useEffect(() => {
    const node = el.current;

    if (node) {
      render(node, initial);

      if (refreshImageChips(node, imagesRef.current)) {
        const now = read(node);
        history.reset({segments: now, caret: null});
        changed.current(now);
      }
    }

    if (autoFocus) node?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Renumber the chips as images come and go, and take out the chip of an image removed from the strip, from the
  // undo history too, so undo never brings back a chip for an image that's gone.
  useEffect(() => {
    const node = el.current;
    if (!node || !refreshImageChips(node, images)) return;
    const h = history;
    h.rewrite(segments => dropImages(segments, images));
    h.moveCaret(readCaret(node));
    changed.current(read(node));
    detect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [images]);

  useEffect(() => {
    const node = el.current;
    if (!node) return;

    // The Edit menu's Undo and Redo reach the box as these; the box's own history answers them instead.
    const beforeInput = (e: InputEvent) => {
      if (
        muted.current ||
        (e.inputType !== 'historyUndo' && e.inputType !== 'historyRedo')
      )
        return;
      e.preventDefault();
      if (e.inputType === 'historyUndo') undo();
      else redo();
    };

    // Keeps the caret of the current step up to date, so undo puts it back where the edit was made.
    const selectionChange = () => {
      const caret = readCaret(node);
      if (caret) history.moveCaret(caret);
    };

    node.addEventListener('beforeinput', beforeInput);
    document.addEventListener('selectionchange', selectionChange);

    return () => {
      node.removeEventListener('beforeinput', beforeInput);
      document.removeEventListener('selectionchange', selectionChange);
    };
  });

  /**
   * Copies the selection as plain text (full URLs for link chips, `[Image n]` for image chips) and as segments, to
   * paste back as chips.
   */
  const copy = (e: React.ClipboardEvent<HTMLElement>): boolean => {
    const node = el.current;
    const copied = node && selectedSegments(node);
    if (!copied) return false;
    e.preventDefault();
    e.clipboardData.setData(
      'text/plain',
      segmentsToText(copied, imagesRef.current),
    );

    // Each image chip keeps its label, to paste as text where its image isn't attached.
    e.clipboardData.setData(
      SEGMENTS_MIME,
      JSON.stringify(
        copied.map(s =>
          typeof s !== 'string' && 'image' in s
            ? {...s, label: imageLabel(imagesRef.current, s.image)}
            : s,
        ),
      ),
    );

    return true;
  };

  /** Pastes copied segments: an image chip comes back as a chip while its image is attached, else as its label. */
  const pasteSegments = (raw: string, plain: string): boolean => {
    const node = el.current;
    if (!node) return false;
    let pasted: (Segment | {image: string; label: string})[];

    try {
      pasted = JSON.parse(raw) as typeof pasted;
    } catch {
      return false;
    }

    if (!Array.isArray(pasted) || !plain) return false;
    const nodes = pasted.map(s =>
      typeof s !== 'string' &&
      'image' in s &&
      !imagesRef.current.some(i => i.key === s.image)
        ? document.createTextNode('label' in s ? s.label : '')
        : segmentNode(s),
    );

    insertAtCaret(node, nodes);
    refreshImageChips(node, imagesRef.current);
    sync('paste');

    return true;
  };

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
        onInput={e => {
          if (muted.current) return;
          const input = e.nativeEvent as InputEvent;
          const h = history;

          // The browser undid or redid one of its own steps without asking first (it doesn't always send
          // `beforeinput`); put the box to the step its own history says instead, or back as it was.
          if (input.inputType === 'historyUndo') restore(h.undo() ?? h.now);
          else if (input.inputType === 'historyRedo')
            restore(h.redo() ?? h.now);
          else sync(input.inputType, input.data);
        }}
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
          // Typing after a click starts a new undo step.
          history.breakRun();
          const target = e.target as HTMLElement;
          const chip = target.closest<HTMLElement>('[data-url]');
          if (!chip) return;
          e.preventDefault();
          if (target.closest('[data-chip-remove]')) {
            chip.remove();
            sync('removeLink');
          } else window.open(chip.dataset.url, '_blank');
        }}
        // Link chips copy and cut as their full URL and image chips as `[Image n]`; both paste back as chips.
        onCopy={copy}
        onCut={e => {
          if (!el.current || !copy(e)) return;
          deleteSelection(el.current);
          sync('cut');
        }}
        onPaste={e => {
          e.preventDefault();

          if (e.clipboardData.files.length) {
            onPasteFiles(e.clipboardData.files);

            return;
          }

          const pasted = e.clipboardData.getData('text/plain');
          const segments = e.clipboardData.getData(SEGMENTS_MIME);
          if (segments && pasteSegments(segments, pasted)) return;
          if (!pasted || !el.current) return;
          const url = pasted.trim();
          insertAtCaret(
            el.current,
            LONE_URL_RE.test(url)
              ? [chipNode(url), document.createTextNode(' ')]
              : [document.createTextNode(pasted)],
          );

          sync('paste');
        }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;

          // ⌘Z, ⇧⌘Z and Ctrl+Y (Ctrl+Z, Ctrl+Shift+Z elsewhere) go to the box's own history.
          const mod = e.metaKey || e.ctrlKey;
          const k = e.key.toLowerCase();

          if (mod && !e.altKey && (k === 'z' || (k === 'y' && e.ctrlKey))) {
            e.preventDefault();
            if (k === 'z' && !e.shiftKey) undo();
            else redo();

            return;
          }

          // Moving the caret by hand ends the run of typing, so the next edit is its own undo step.
          if (/^(Arrow|Home|End|Page)/.test(e.key)) history.breakRun();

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
