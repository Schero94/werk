import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import "./diff-viewer.css";
import { GH_THEME } from "./github";
import { languageFor, monaco } from "./monaco";
import { lineLabel, type ReviewComment } from "./review";

export type Draft = Pick<ReviewComment, "side" | "startLine" | "endLine" | "anchor" | "code">;

interface Props {
  path: string;
  original: string;
  modified: string;
  comments: ReviewComment[];
  draft: Draft | null;
  /** Other comments are waiting, so a new one joins the review rather than starting it. */
  reviewing: boolean;
  onStartDraft: (draft: Draft) => void;
  onCancelDraft: () => void;
  onAddComment: (text: string) => void;
  onDeleteComment: (id: string) => void;
}

const MONO = 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';

/** What the plain editor and both sides of the diff editor share. */
const EDITOR_OPTIONS: monaco.editor.IEditorOptions & { theme: string } = {
  theme: GH_THEME,
  readOnly: true,
  domReadOnly: true,
  wordWrap: "on",
  wrappingIndent: "same",
  glyphMargin: false,
  folding: false,
  lineNumbersMinChars: 4,
  // Room for the +/− markers, which otherwise run into the line numbers and the code.
  lineDecorationsWidth: 18,
  renderLineHighlight: "none",
  occurrencesHighlight: "off",
  selectionHighlight: false,
  matchBrackets: "never",
  guides: { indentation: false },
  stickyScroll: { enabled: false },
  contextmenu: false,
  minimap: { enabled: false },
  overviewRulerLanes: 0,
  hideCursorInOverviewRuler: true,
  scrollBeyondLastLine: false,
  scrollbar: { vertical: "hidden", horizontal: "hidden", alwaysConsumeMouseWheel: false, handleMouseWheel: false },
  automaticLayout: true,
  fontFamily: MONO,
  fontSize: 12,
  lineHeight: 20,
  padding: { top: 0, bottom: 0 },
  // Copy plain text: the default puts the editor's colours, font and white background on the clipboard too,
  // which pastes as a styled block into chat apps, docs and mail.
  copyWithSyntaxHighlighting: false,
  // With nothing selected, ⌘C would otherwise copy the line under the hidden cursor over what's on the clipboard.
  emptySelectionClipboard: false,
};

/**
 * One file's unified diff in Monaco, styled like GitHub. It grows to fit its content so the page scrolls,
 * not the editor, and review comments sit under the lines they're on.
 */
export function DiffViewer(props: Props) {
  const { path, original, modified, comments, draft, reviewing } = props;
  const deletedFile = modified === "" && original !== "";
  const frame = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  // The "+" over a removed line, which Monaco draws outside its own lines and so can't decorate.
  const [removedPlus, setRemovedPlus] = useState<{ top: number; left: number; draft: Draft } | null>(null);
  // The editor that shows the file and takes comments: the diff's modified side, or the plain editor.
  const [editor, setEditor] = useState<monaco.editor.ICodeEditor | null>(null);
  // Handlers change every render; the editor's listeners and zones read the latest through this.
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    const language = languageFor(path);
    const originalModel = monaco.editor.createModel(original, language);
    const modifiedModel = monaco.editor.createModel(modified, language);

    // Monaco diffs a new file against one empty line, so it showed a removed line 1 above the file (and a deleted
    // file an added one). A file that is wholly new or deleted gets a plain editor with every line marked instead.
    const whole = original === "" && modified !== "" ? "added" : modified === "" && original !== "" ? "deleted" : null;
    const shownModel = whole === "deleted" ? originalModel : modifiedModel;
    const commentSide = whole === "deleted" ? "old" : "new";
    let diff: monaco.editor.IStandaloneDiffEditor | null = null;
    let side: monaco.editor.ICodeEditor;
    if (whole) {
      const plain = monaco.editor.create(host.current!, { ...EDITOR_OPTIONS, model: shownModel });
      const last = shownModel.getLineCount();
      plain.createDecorationsCollection([
        {
          range: new monaco.Range(1, 1, last, shownModel.getLineMaxColumn(last)),
          options: {
            isWholeLine: true,
            className: whole === "added" ? "review-line-insert" : "review-line-delete",
            linesDecorationsClassName: whole === "added" ? "review-sign-insert" : "review-sign-delete",
          },
        },
      ]);
      side = plain;
    } else {
      diff = monaco.editor.createDiffEditor(host.current!, {
        ...EDITOR_OPTIONS,
        originalEditable: false,
        renderSideBySide: false,
        renderIndicators: true,
        renderMarginRevertIcon: false,
        renderOverviewRuler: false,
        hideUnchangedRegions: { enabled: true, contextLineCount: 3, minimumLineCount: 3, revealLineCount: 20 },
        diffWordWrap: "on",
      });
      diff.setModel({ original: originalModel, modified: modifiedModel });
      // In the unified view the modified editor shows everything, so it sets the height and takes comments.
      side = diff.getModifiedEditor();
    }
    const fit = () => {
      if (host.current) host.current.style.height = `${Math.max(side.getContentHeight(), 20)}px`;
    };
    side.onDidContentSizeChange(fit);
    fit();

    const glyph = side.createDecorationsCollection();
    const hoverable = [
      monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS,
      monaco.editor.MouseTargetType.GUTTER_LINE_DECORATIONS,
      monaco.editor.MouseTargetType.CONTENT_TEXT,
      monaco.editor.MouseTargetType.CONTENT_EMPTY,
    ];
    side.onMouseMove((e) => {
      const line = e.target.position?.lineNumber;
      if (drag) return glyph.clear();
      if (line && hoverable.includes(e.target.type)) {
        glyph.set([
          { range: new monaco.Range(line, 1, line, 1), options: { linesDecorationsClassName: "review-add-glyph" } },
        ]);
      } else {
        glyph.clear();
      }
    });
    side.onMouseLeave(() => glyph.clear());
    // Pressing the "+" and dragging to another line comments on every line between, as on GitHub. Without a
    // drag, a selection the line falls in sets the range instead.
    const dragRange = side.createDecorationsCollection();
    let drag: { from: number; to: number } | null = null;
    const showDrag = () => {
      if (!drag) return dragRange.clear();
      const [start, end] = [Math.min(drag.from, drag.to), Math.max(drag.from, drag.to)];
      dragRange.set([
        {
          range: new monaco.Range(start, 1, end, 1),
          options: {
            isWholeLine: true,
            className: "review-draft-line",
            linesDecorationsClassName: "review-draft-gutter",
          },
        },
      ]);
    };
    const finishDrag = () => {
      if (!drag) return;
      let [start, end] = [Math.min(drag.from, drag.to), Math.max(drag.from, drag.to)];
      drag = null;
      dragRange.clear();
      const selection = side.getSelection();
      if (
        start === end &&
        selection &&
        !selection.isEmpty() &&
        start >= selection.startLineNumber &&
        start <= selection.endLineNumber
      ) {
        start = selection.startLineNumber;
        end = selection.endLineNumber;
        if (selection.endColumn === 1 && end > start) end -= 1;
      }
      // Monaco selects the lines the drag passed over; the highlight takes over from here.
      side.setSelection(new monaco.Selection(start, 1, start, 1));
      const code = shownModel.getValueInRange(new monaco.Range(start, 1, end, shownModel.getLineMaxColumn(end)));
      latest.current.onStartDraft({ side: commentSide, startLine: start, endLine: end, anchor: end, code });
    };
    side.onMouseDown((e) => {
      const onPlus =
        e.target.type === monaco.editor.MouseTargetType.GUTTER_LINE_DECORATIONS &&
        e.target.element?.classList.contains("review-add-glyph");
      if (!onPlus || !e.target.position) return;
      const line = e.target.position.lineNumber;
      drag = { from: line, to: line };
      showDrag();
    });
    // Monaco has no public drag event and captures the pointer while pressed, so the window follows it.
    const onDragMove = (e: MouseEvent) => {
      if (!drag) return;
      const target = side.getTargetAtClientPoint(e.clientX, e.clientY);
      const line = target?.position?.lineNumber;
      if (!line || line === drag.to) return;
      drag.to = line;
      showDrag();
    };
    window.addEventListener("mousemove", onDragMove);
    side.onMouseUp(finishDrag);
    window.addEventListener("mouseup", finishDrag);

    // Removed lines are a block Monaco renders between the lines, with its own "copy" lightbulb menu. That menu
    // is hidden in CSS and kept from clicks here, and hovering a removed line offers a comment instead.
    const removedBlocks = () => [...host.current!.querySelectorAll(".view-lines.line-delete")];
    /** The line after which a removed-lines block sits, and the removed line each of its rows shows. */
    const blockLines = (block: Element): { anchor: number; lines: number[] } | null => {
      if (!diff) return null;
      const box = block.getBoundingClientRect();
      const target = side.getTargetAtClientPoint(box.left + 1, box.top + 1);
      if (
        !target ||
        (target.type !== monaco.editor.MouseTargetType.CONTENT_VIEW_ZONE &&
          target.type !== monaco.editor.MouseTargetType.GUTTER_VIEW_ZONE)
      ) {
        return null;
      }
      const anchor = (target.detail as monaco.editor.IMouseTargetViewZoneData).afterLineNumber;
      // The block for a change sits after the line before it, or after the line a pure deletion followed.
      const change = (diff.getLineChanges() ?? []).find(
        (c) =>
          c.originalEndLineNumber > 0 &&
          (c.modifiedEndLineNumber === 0 ? c.modifiedStartLineNumber : c.modifiedStartLineNumber - 1) === anchor,
      );
      if (!change) return null;
      // A wrapped line takes several rows: each removed line uses rows until its text is used up.
      const rows = [...block.children];
      const lines: number[] = [];
      let next = 0;
      for (let line = change.originalStartLineNumber; line <= change.originalEndLineNumber; line++) {
        const length = originalModel.getLineLength(line);
        let used = 0;
        while (next < rows.length) {
          used += rows[next++]!.textContent?.length ?? 0;
          lines.push(line);
          if (used >= length) break;
        }
      }
      return { anchor, lines };
    };
    const removedLineAt = (
      x: number,
      y: number,
    ): { line: number; anchor: number; rowTop: number; markerRight: number | null } | null => {
      const within = (el: Element) => {
        const r = el.getBoundingClientRect();
        return y >= r.top && y < r.bottom && x >= r.left;
      };
      const block = removedBlocks().find(within);
      const found = block && blockLines(block);
      if (!block || !found) return null;
      const rows = [...block.children];
      const row = rows.findIndex(within);
      const line = found.lines[row];
      if (line === undefined) return null;
      const margin = [...host.current!.querySelectorAll(".inline-deleted-margin-view-zone")].find(within);
      return {
        line,
        anchor: found.anchor,
        rowTop: rows[row]!.getBoundingClientRect().top,
        markerRight: margin?.getBoundingClientRect().right ?? null,
      };
    };
    // Removed lines aren't part of the editor's text, so Monaco can't copy them; they're selected natively (see
    // the CSS). A plain copy would keep Monaco's no-break spaces and split wrapped lines, so it's rebuilt here.
    const onCopy = (e: ClipboardEvent) => {
      const selection = document.getSelection();
      const active = document.activeElement;
      // Monaco and the comment boxes copy their own selections.
      if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) return;
      if (!selection || selection.isCollapsed || selection.rangeCount === 0 || !e.clipboardData) return;
      const range = selection.getRangeAt(0);
      const blocks = removedBlocks().filter((b) => range.intersectsNode(b));
      if (blocks.length === 0) return;
      const text = blocks
        .map((b) => removedText(b, range, blockLines(b)?.lines))
        .filter((t) => t !== "")
        .join("\n");
      if (!text) return;
      e.clipboardData.setData("text/plain", text);
      e.preventDefault();
    };
    document.addEventListener("copy", onCopy);
    const el = frame.current!;
    const onMove = (e: MouseEvent) => {
      if (!diff) return;
      const hit = removedLineAt(e.clientX, e.clientY);
      if (!hit) return setRemovedPlus(null);
      const { line, anchor, rowTop, markerRight } = hit;
      const base = el.getBoundingClientRect();
      setRemovedPlus({
        top: rowTop - base.top,
        left: (markerRight ?? base.left + side.getLayoutInfo().contentLeft) - base.left,
        draft: { side: "old", startLine: line, endLine: line, anchor, code: originalModel.getLineContent(line) },
      });
    };
    const onLeave = () => setRemovedPlus(null);
    const blockMenu = (e: MouseEvent) => {
      if ((e.target as Element).closest?.(".line-delete, .inline-deleted-margin-view-zone")) e.stopPropagation();
    };
    el.addEventListener("mousemove", onMove);
    el.addEventListener("mouseleave", onLeave);
    el.addEventListener("mousedown", blockMenu, true);

    setEditor(side);
    return () => {
      document.removeEventListener("copy", onCopy);
      el.removeEventListener("mousemove", onMove);
      el.removeEventListener("mouseleave", onLeave);
      el.removeEventListener("mousedown", blockMenu, true);
      window.removeEventListener("mouseup", finishDrag);
      window.removeEventListener("mousemove", onDragMove);
      setRemovedPlus(null);
      setEditor(null);
      (diff ?? side).dispose();
      originalModel.dispose();
      modifiedModel.dispose();
    };
  }, [path, original, modified]);

  // Comments and the open draft are view zones: gaps between lines that hold React-rendered cards.
  useEffect(() => {
    if (!editor) return;
    const side = editor;
    const items: { line: number; node: ReactNode }[] = comments.map((c) => ({
      line: c.anchor,
      node: <CommentCard comment={c} onDelete={() => latest.current.onDeleteComment(c.id)} />,
    }));
    if (draft) {
      items.push({
        line: draft.anchor,
        node: (
          <DraftCard
            label={lineLabel(draft)}
            reviewing={reviewing}
            onCancel={() => latest.current.onCancelDraft()}
            onSubmit={(text) => latest.current.onAddComment(text)}
          />
        ),
      });
    }
    // A removed line's draft is in Monaco's removed-lines block, which can't be decorated. A deleted file's lines
    // are the plain editor's own, so its drafts are "old" and can be.
    const highlight = side.createDecorationsCollection(
      draft && (draft.side === "new" || deletedFile)
        ? [
            {
              range: new monaco.Range(draft.startLine, 1, draft.endLine, 1),
              options: {
                isWholeLine: true,
                className: "review-draft-line",
                linesDecorationsClassName: "review-draft-gutter",
              },
            },
          ]
        : [],
    );

    const made: { id: string; root: Root }[] = [];
    side.changeViewZones((accessor) => {
      for (const item of items) {
        const dom = document.createElement("div");
        dom.className = "review-zone";
        // Clicks and keys in a card would bubble up to Monaco, which captures the pointer on press and takes keys
        // for its own shortcuts. The card's events stay with the card.
        for (const type of ["pointerdown", "mousedown", "mouseup", "click", "keydown", "keyup", "keypress"]) {
          dom.addEventListener(type, (e) => e.stopPropagation());
        }
        // A high ordinal puts comments after Monaco's removed-lines block when both follow the same line.
        const zone = {
          afterLineNumber: item.line,
          ordinal: 100_000,
          heightInPx: 120,
          domNode: dom,
          suppressMouseDown: true,
        };
        const id = accessor.addZone(zone);
        const root = createRoot(dom);
        const onHeight = (h: number) => {
          if (!h || Math.abs(h - zone.heightInPx) < 1) return;
          zone.heightInPx = h;
          side.changeViewZones((a) => a.layoutZone(id));
        };
        root.render(<ZoneBox onHeight={onHeight}>{item.node}</ZoneBox>);
        made.push({ id, root });
      }
    });
    return () => {
      highlight.clear();
      side.changeViewZones((accessor) => {
        for (const { id } of made) accessor.removeZone(id);
      });
      // Unmounting while React is still committing is an error, so wait for it to finish.
      setTimeout(() => {
        for (const { root } of made) root.unmount();
      });
    };
  }, [editor, comments, draft, reviewing, deletedFile]);

  return (
    <div ref={frame} className="relative">
      <div ref={host} className="review-diff w-full" />
      {removedPlus && (
        <button
          type="button"
          aria-label="Comment on this removed line"
          className="review-add-float"
          style={{ top: removedPlus.top + 2, left: removedPlus.left - 17 }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            latest.current.onStartDraft(removedPlus.draft);
            setRemovedPlus(null);
          }}
        >
          +
        </button>
      )}
    </div>
  );
}

/** The part of a native selection inside a removed-lines block, as the code it shows. */
function removedText(block: Element, range: Range, lines: number[] | undefined): string {
  const offsetIn = (row: Element, node: Node, offset: number) => {
    const r = document.createRange();
    r.setStart(row, 0);
    r.setEnd(node, offset);
    return r.toString().length;
  };
  let out = "";
  let prev: number | null = null;
  [...block.children].forEach((row, i) => {
    if (!range.intersectsNode(row)) return;
    const text = row.textContent ?? "";
    const start = row.contains(range.startContainer) ? offsetIn(row, range.startContainer, range.startOffset) : 0;
    const end = row.contains(range.endContainer) ? offsetIn(row, range.endContainer, range.endOffset) : text.length;
    // Rows of one wrapped line join up; without the line map each row is its own line.
    const line = lines?.[i] ?? -1 - i;
    if (prev !== null && line !== prev) out += "\n";
    out += text.slice(start, end);
    prev = line;
  });
  return out.replace(/\u00a0/g, " ");
}

/** Reports its height so the zone it sits in grows and shrinks with it. */
function ZoneBox({ onHeight, children }: { onHeight: (h: number) => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const observer = new ResizeObserver(() => onHeight(el.offsetHeight));
    observer.observe(el);
    onHeight(el.offsetHeight);
    return () => observer.disconnect();
  }, [onHeight]);
  return (
    <div ref={ref} className="bg-white py-2.5 pr-4 pl-3 font-sans text-[13.5px] text-[#1f2328]">
      <div className="max-w-[720px]">{children}</div>
    </div>
  );
}

const CARD =
  "rounded-[10px] border border-[#e4e7eb] bg-white shadow-[0_1px_2px_rgba(31,35,40,0.04),0_4px_12px_rgba(31,35,40,0.04)]";

function Avatar() {
  return (
    <span className="inline-flex size-[18px] shrink-0 items-center justify-center rounded-full bg-[#dbeafe] text-[10px] font-semibold text-[#1d4ed8]">
      Y
    </span>
  );
}

function CommentCard({ comment, onDelete }: { comment: ReviewComment; onDelete: () => void }) {
  return (
    <div className={`group/comment px-3.5 py-2.5 ${CARD}`}>
      <div className="flex items-center gap-2 text-[12px]">
        <Avatar />
        <span className="font-medium">You</span>
        <span className="text-[#8c959f]">{lineLabel(comment)}</span>
        <span className="rounded-full bg-[#fff8e5] px-1.5 text-[10.5px] leading-[17px] font-medium text-[#9a6700]">
          Pending
        </span>
        <button
          type="button"
          className="ml-auto cursor-pointer rounded-md px-1.5 py-0.5 text-[12px] text-[#8c959f] opacity-0 transition-opacity group-hover/comment:opacity-100 hover:bg-[#fff1f0] hover:text-[#cf222e] focus-visible:opacity-100"
          onClick={onDelete}
        >
          Delete
        </button>
      </div>
      <p className="mt-1.5 pl-[26px] leading-[1.55] whitespace-pre-wrap text-[#1f2328]">{comment.text}</p>
    </div>
  );
}

function DraftCard({
  label,
  reviewing,
  onCancel,
  onSubmit,
}: {
  label: string;
  reviewing: boolean;
  onCancel: () => void;
  onSubmit: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const submit = () => text.trim() && onSubmit(text.trim());
  return (
    <div
      className={`transition-[border-color,box-shadow] duration-150 focus-within:border-[#9ec5fe] focus-within:shadow-[0_0_0_3px_rgba(9,105,218,0.08),0_4px_12px_rgba(31,35,40,0.05)] ${CARD}`}
    >
      <div className="flex items-center gap-2 px-3.5 pt-2.5 text-[12px] text-[#8c959f]">
        <Avatar />
        Commenting on {label.toLowerCase()}
      </div>
      <textarea
        ref={ref}
        value={text}
        rows={3}
        placeholder="Leave a comment…"
        className="block min-h-[64px] w-full resize-none bg-transparent px-3.5 pt-2 pb-1 leading-[1.55] outline-none placeholder:text-[#a8b0b8] [field-sizing:content]"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
          if (e.key === "Escape") onCancel();
        }}
      />
      <div className="flex items-center gap-1.5 px-2.5 pt-1 pb-2.5">
        <span className="pl-1 text-[11.5px] text-[#a8b0b8]">⌘↵ to {reviewing ? "add" : "start"} · Esc to cancel</span>
        <button
          type="button"
          className="ml-auto h-7 cursor-pointer rounded-md px-2.5 text-[12.5px] text-[#59636e] hover:bg-[#f3f4f6] hover:text-[#1f2328]"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="h-7 cursor-pointer rounded-md bg-[#1f883d] px-3 text-[12.5px] font-medium text-white shadow-[0_1px_0_rgba(31,35,40,0.1)] transition-colors hover:bg-[#1a7f37] disabled:cursor-not-allowed disabled:bg-[#e9ecef] disabled:text-[#a8b0b8] disabled:shadow-none"
          disabled={!text.trim()}
          onClick={submit}
        >
          {reviewing ? "Add comment" : "Start review"}
        </button>
      </div>
    </div>
  );
}
