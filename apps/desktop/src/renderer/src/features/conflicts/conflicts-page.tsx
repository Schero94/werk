import type { ConflictCheckout, ConflictFile } from "@shared/types";
import {
  CheckIcon,
  GitMergeIcon,
  LoaderIcon,
  PencilIcon,
  RotateCcwIcon,
  SparklesIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { GH_BUTTON, GH_PRIMARY, GH_THEME, languageFor, monaco } from "@/features/changes";
import { cn } from "@/lib/utils";
import { type Choice, type ConflictBlock, choose, countConflicts, parseConflicts } from "./markers";
import type { ConflictsApi } from "./use-conflicts";

/** What each side of a block is called, from the user's point of view; see `markers.ts` on why it depends. */
interface SideNames {
  ours: string;
  theirs: string;
  /** The whole-file resolution main takes for each side; it speaks of the user's side as "mine". */
  oursKind: "mine" | "theirs";
  theirsKind: "mine" | "theirs";
}

function sideNames(operation: ConflictCheckout["operation"]): SideNames {
  if (operation === "rebase") return { ours: "Incoming", theirs: "Mine", oursKind: "theirs", theirsKind: "mine" };
  if (operation === "merge") return { ours: "Mine", theirs: "Incoming", oursKind: "mine", theirsKind: "theirs" };
  // A stash put back on top of new commits: the commits are checked out, the stash holds the user's work.
  return { ours: "Committed", theirs: "Your uncommitted work", oursKind: "mine", theirsKind: "theirs" };
}

const OPERATION = { merge: "merge", rebase: "rebase" } as const;

/**
 * Resolving conflicts by hand: every conflicted file in the checkout, each clashing block with its two sides to keep
 * one or both, or the whole file to edit. A file is saved and staged when marked resolved; the merge is committed (or
 * the rebase continued) once none are left.
 */
export function ConflictsPage({
  conflicts,
  running,
  onAskAgent,
  onClose,
}: {
  conflicts: ConflictsApi;
  /** The agent is mid-turn here, so files can't be changed under it. */
  running: boolean;
  onAskAgent: () => void;
  onClose: () => void;
}) {
  const { state, count, busy, error, act } = conflicts;
  const checkouts = state?.checkouts ?? [];
  const operation = checkouts.find((c) => c.operation)?.operation ?? null;
  const verb = operation ? OPERATION[operation] : null;
  const many = checkouts.length > 1;
  const locked = busy || running;

  const finish = async () => {
    if (await act((place) => window.rokura.finishConflicts(place))) onClose();
  };
  const abort = () => {
    if (!verb) return;
    if (
      !confirm(
        `Abort the ${verb}?\nThe checkout goes back to how it was before the ${verb}, and resolutions made so far are lost.`,
      )
    )
      return;
    void act((place) => window.rokura.abortConflicts(place)).then((ok) => ok && onClose());
  };

  return (
    <div className="min-h-full text-[14px] text-ink">
      <div className="sticky top-0 z-30 flex h-16 min-w-0 items-center gap-3 bg-surface-soft px-4 pb-4">
        <GitMergeIcon size={16} className="shrink-0 text-muted-ink" />
        <span className="shrink-0 font-semibold whitespace-nowrap">Resolve conflicts</span>
        {count > 0 && (
          <span className="shrink-0 rounded-full bg-[#ffebe9] px-1.5 text-[12px] font-medium text-[#d1242f]">
            {count} {count === 1 ? "file" : "files"}
          </span>
        )}
        <span className="ml-auto" />
        {busy && <LoaderIcon size={14} className="animate-spin text-muted-ink" />}
        {count > 0 && (
          <button
            type="button"
            className={GH_BUTTON}
            disabled={locked}
            title={running ? "The agent is working" : "Ask the agent to resolve the conflicts in this thread"}
            onClick={onAskAgent}
          >
            <SparklesIcon size={14} />
            Ask the agent
          </button>
        )}
        {verb && (
          <button type="button" className={GH_BUTTON} disabled={locked} onClick={abort}>
            <XIcon size={14} />
            Abort {verb}
          </button>
        )}
        {verb && (
          <button
            type="button"
            className={GH_PRIMARY}
            disabled={locked || count > 0}
            title={count > 0 ? "Resolve every file first" : undefined}
            onClick={() => void finish()}
          >
            <CheckIcon size={14} />
            {verb === "merge" ? "Commit merge" : "Continue rebase"}
          </button>
        )}
      </div>

      <div className="flex flex-col gap-4 px-4 pb-4">
        {error && (
          <p className="rounded-md border border-[#d1242f66] bg-[#ffebe9] px-3 py-2 text-[12px] whitespace-pre-wrap text-[#d1242f]">
            {error}
          </p>
        )}
        {running && (
          <p className="rounded-md border border-hairline bg-surface px-3 py-2 text-[12px] text-muted-ink">
            The agent is working in this checkout. Files can be resolved here once it stops.
          </p>
        )}
        {state && checkouts.length === 0 && (
          <div className="flex flex-col items-center gap-2 rounded-md border border-dashed border-hairline py-16 text-center text-muted-ink">
            <CheckIcon size={24} strokeWidth={1.5} />
            <span className="text-[14px] font-medium text-ink">No conflicts</span>
            <span className="text-[12px]">Nothing here is waiting to be merged.</span>
            <button type="button" className={cn(GH_BUTTON, "mt-2")} onClick={onClose}>
              Back to the conversation
            </button>
          </div>
        )}
        {verb && count === 0 && (
          <div className="flex items-center gap-2 rounded-md border border-[#1f883d66] bg-[#dafbe1] px-3 py-2 text-[13px] text-[#116329]">
            <CheckIcon size={14} />
            Every conflict is resolved. {verb === "merge" ? "Commit the merge" : "Continue the rebase"} to finish.
          </div>
        )}
        {checkouts.map((c) =>
          c.files.map((file) => (
            <FileConflict
              // A new version on disk (saved here or elsewhere) starts the file over.
              key={`${c.path}\0${file.path}\0${file.text ?? ""}`}
              checkout={c}
              file={file}
              label={many ? `${c.name}/${file.path}` : file.path}
              locked={locked}
              onResolve={(resolution) =>
                void act((place) =>
                  window.rokura.resolveConflict(place, { checkout: c.path, path: file.path, resolution }),
                )
              }
            />
          )),
        )}
      </div>
    </div>
  );
}

type Resolution = { kind: "text"; text: string } | { kind: "mine" | "theirs" };

function FileConflict({
  checkout,
  file,
  label,
  locked,
  onResolve,
}: {
  checkout: ConflictCheckout;
  file: ConflictFile;
  label: string;
  locked: boolean;
  onResolve: (resolution: Resolution) => void;
}) {
  const names = sideNames(checkout.operation);
  const original = file.text ?? "";
  const [draft, setDraft] = useState(original);
  const [editing, setEditing] = useState(false);
  const left = useMemo(() => countConflicts(draft), [draft]);
  const changed = draft !== original;
  // A file one side deleted, a binary file or one too large has no blocks to pick from: it's one side or the other.
  const whole = file.deletedBy !== null || file.text === null;

  return (
    <section className="overflow-hidden rounded-md border border-[#d1d9e0] bg-white">
      <header className="flex min-h-11 flex-wrap items-center gap-2 border-b border-[#d1d9e0] bg-[#f6f8fa] px-3 py-1.5">
        <TriangleAlertIcon size={14} className={left > 0 || whole ? "text-[#bc4c00]" : "text-[#1a7f37]"} />
        <span className="min-w-0 truncate font-mono text-[12px] font-semibold" title={label}>
          {label}
        </span>
        {!whole && (
          <span className="text-[12px] whitespace-nowrap text-muted-ink">
            {left > 0 ? `${left} ${left === 1 ? "conflict" : "conflicts"} left` : "No conflicts left"}
          </span>
        )}
        <span className="ml-auto flex flex-wrap items-center gap-1.5">
          {!whole && (
            <>
              <button
                type="button"
                className={GH_BUTTON}
                disabled={locked}
                title={`Resolve the whole file to ${names.ours.toLowerCase()}'s version`}
                onClick={() => onResolve({ kind: names.oursKind })}
              >
                All {names.ours.toLowerCase()}
              </button>
              <button
                type="button"
                className={GH_BUTTON}
                disabled={locked}
                title={`Resolve the whole file to ${names.theirs.toLowerCase()}'s version`}
                onClick={() => onResolve({ kind: names.theirsKind })}
              >
                All {names.theirs.toLowerCase()}
              </button>
              <button
                type="button"
                className={cn(GH_BUTTON, editing && "bg-[#eff2f5]")}
                aria-pressed={editing}
                disabled={locked}
                onClick={() => setEditing((e) => !e)}
              >
                <PencilIcon size={13} />
                Edit
              </button>
              {changed && (
                <button type="button" className={GH_BUTTON} disabled={locked} onClick={() => setDraft(original)}>
                  <RotateCcwIcon size={13} />
                  Reset
                </button>
              )}
              <button
                type="button"
                className={GH_PRIMARY}
                disabled={locked || left > 0}
                title={left > 0 ? "Pick a side for every conflict first" : "Save the file and mark it resolved"}
                onClick={() => onResolve({ kind: "text", text: draft })}
              >
                <CheckIcon size={13} />
                Mark resolved
              </button>
            </>
          )}
        </span>
      </header>

      {whole ? (
        <WholeFile file={file} names={names} locked={locked} onResolve={onResolve} />
      ) : editing ? (
        <Editor path={file.path} value={draft} onChange={setDraft} readOnly={locked} />
      ) : (
        <Blocks text={draft} names={names} locked={locked} onChoose={(i, c) => setDraft(choose(draft, i, c))} />
      )}
    </section>
  );
}

/** The choices for a file that can only be taken whole. */
function WholeFile({
  file,
  names,
  locked,
  onResolve,
}: {
  file: ConflictFile;
  names: SideNames;
  locked: boolean;
  onResolve: (resolution: Resolution) => void;
}) {
  // Main speaks of the user's side as "mine"; name each choice from the page's point of view.
  const nameOf = (kind: "mine" | "theirs") => (names.oursKind === kind ? names.ours : names.theirs);
  const choices: { kind: "mine" | "theirs"; label: string }[] =
    file.deletedBy === "both"
      ? [{ kind: "mine", label: "Delete it" }]
      : file.deletedBy
        ? [
            { kind: file.deletedBy, label: "Delete it" },
            {
              kind: file.deletedBy === "mine" ? "theirs" : "mine",
              label: `Keep ${nameOf(file.deletedBy === "mine" ? "theirs" : "mine").toLowerCase()}'s version`,
            },
          ]
        : [
            { kind: "mine", label: `Use ${nameOf("mine").toLowerCase()}` },
            { kind: "theirs", label: `Use ${nameOf("theirs").toLowerCase()}` },
          ];
  const why =
    file.deletedBy === "both"
      ? "Both sides deleted this file."
      : file.deletedBy
        ? `${nameOf(file.deletedBy)} deleted this file, and ${nameOf(file.deletedBy === "mine" ? "theirs" : "mine").toLowerCase()} changed it.`
        : "This file is binary or too large to merge here, so one side's version has to be taken whole.";
  return (
    <div className="flex flex-wrap items-center gap-3 px-3 py-3 text-[13px] text-muted-ink">
      <span className="min-w-0 flex-1">{why}</span>
      {choices.map((c) => (
        <button
          key={c.kind}
          type="button"
          className={GH_BUTTON}
          disabled={locked}
          onClick={() => onResolve({ kind: c.kind })}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}

/** Lines of unchanged text kept around a conflict; the rest folds into a count. */
const CONTEXT = 3;

/** The file as unchanged text around its conflict blocks, each with its two sides to pick from. */
function Blocks({
  text,
  names,
  locked,
  onChoose,
}: {
  text: string;
  names: SideNames;
  locked: boolean;
  onChoose: (index: number, choice: Choice) => void;
}) {
  const segments = useMemo(() => parseConflicts(text), [text]);
  let index = -1;
  return (
    <div className="font-mono text-[12px] leading-5">
      {segments.map((s, i) => {
        if (s.kind === "text") {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: segments are positional; they re-parse as the draft changes.
            <Context key={i} text={s.text} first={i === 0} last={i === segments.length - 1} />
          );
        }
        index++;
        const at = index;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: as above.
          <Block key={i} block={s} names={names} locked={locked} onChoose={(c) => onChoose(at, c)} />
        );
      })}
    </div>
  );
}

function Context({ text, first, last }: { text: string; first: boolean; last: boolean }) {
  const lines = text.replace(/\n$/, "").split("\n");
  const [open, setOpen] = useState(false);
  // Show the lines next to a conflict: the end of the text before one, the start of the text after one.
  const head = first ? 0 : CONTEXT;
  const tail = last ? 0 : CONTEXT;
  if (open || lines.length <= head + tail + 1) return <Lines lines={lines} />;
  const hidden = lines.length - head - tail;
  return (
    <>
      <Lines lines={lines.slice(0, head)} />
      <button
        type="button"
        className="block w-full cursor-pointer bg-[#ddf4ff80] px-3 text-left text-[#59636e] hover:bg-[#ddf4ff]"
        onClick={() => setOpen(true)}
      >
        ⋯ {hidden} unchanged {hidden === 1 ? "line" : "lines"}
      </button>
      <Lines lines={lines.slice(lines.length - tail)} />
    </>
  );
}

function Lines({ lines, className }: { lines: string[]; className?: string }) {
  if (lines.length === 0) return null;
  return <pre className={cn("overflow-x-auto px-3 whitespace-pre-wrap break-all", className)}>{lines.join("\n")}</pre>;
}

function Block({
  block,
  names,
  locked,
  onChoose,
}: {
  block: ConflictBlock;
  names: SideNames;
  locked: boolean;
  onChoose: (choice: Choice) => void;
}) {
  const side = (text: string) => (text === "" ? [] : text.replace(/\n$/, "").split("\n"));
  const pick =
    "cursor-pointer rounded px-1.5 font-sans font-medium hover:underline disabled:cursor-not-allowed disabled:opacity-50";
  return (
    <div className="my-1 border-y border-[#d1d9e0]">
      <div className="flex items-center gap-2 bg-[#dafbe1] px-3 font-sans text-[11px] text-[#116329]">
        <span className="font-semibold">{names.ours}</span>
        {block.oursLabel && <span className="truncate opacity-70">{block.oursLabel}</span>}
        <span className="ml-auto flex gap-1">
          <button type="button" className={pick} disabled={locked} onClick={() => onChoose("ours")}>
            Keep {names.ours.toLowerCase()}
          </button>
          <button type="button" className={pick} disabled={locked} onClick={() => onChoose("both")}>
            Keep both
          </button>
        </span>
      </div>
      <Lines lines={side(block.ours)} className="bg-[#e6ffec]" />
      {side(block.ours).length === 0 && <p className="bg-[#e6ffec] px-3 font-sans text-[#59636e] italic">(nothing)</p>}
      <div className="flex items-center gap-2 bg-[#ddf4ff] px-3 font-sans text-[11px] text-[#0550ae]">
        <span className="font-semibold">{names.theirs}</span>
        {block.theirsLabel && <span className="truncate opacity-70">{block.theirsLabel}</span>}
        <span className="ml-auto">
          <button type="button" className={pick} disabled={locked} onClick={() => onChoose("theirs")}>
            Keep {names.theirs.toLowerCase()}
          </button>
        </span>
      </div>
      <Lines lines={side(block.theirs)} className="bg-[#f0f8ff]" />
      {side(block.theirs).length === 0 && (
        <p className="bg-[#f0f8ff] px-3 font-sans text-[#59636e] italic">(nothing)</p>
      )}
    </div>
  );
}

const MONO = 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';

/** The whole file to edit by hand, markers and all; it grows with the file up to a point, then scrolls. */
function Editor({
  path,
  value,
  onChange,
  readOnly,
}: {
  path: string;
  value: string;
  onChange: (text: string) => void;
  readOnly: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const [height, setHeight] = useState(200);
  const latest = useRef(onChange);
  latest.current = onChange;

  // biome-ignore lint/correctness/useExhaustiveDependencies: made once per file; value and readOnly follow below.
  useEffect(() => {
    const model = monaco.editor.createModel(value, languageFor(path));
    const e = monaco.editor.create(host.current!, {
      model,
      theme: GH_THEME,
      readOnly,
      wordWrap: "on",
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      automaticLayout: true,
      fontFamily: MONO,
      fontSize: 12,
      lineHeight: 20,
      lineNumbersMinChars: 4,
      stickyScroll: { enabled: false },
      scrollbar: { alwaysConsumeMouseWheel: false },
    });
    editor.current = e;
    const fit = () => setHeight(Math.min(640, Math.max(120, e.getContentHeight())));
    fit();
    const subs = [e.onDidContentSizeChange(fit), model.onDidChangeContent(() => latest.current(model.getValue()))];
    return () => {
      for (const s of subs) s.dispose();
      e.dispose();
      model.dispose();
      editor.current = null;
    };
  }, [path]);

  useEffect(() => {
    const e = editor.current;
    if (e && e.getValue() !== value) e.setValue(value);
  }, [value]);

  useEffect(() => editor.current?.updateOptions({ readOnly }), [readOnly]);

  return <div ref={host} style={{ height }} />;
}
