import { parseMcpToolName, toolCallSubject } from "@rokura/protocol";
import { CodeBlock, CodePre, languageFor } from "@/components/code-block";
import { FileTree } from "@/components/file-tree";
import { ChevronRightIcon, SpinnerIcon, XIcon } from "@/components/icons";
import { McpLogo } from "@/features/mcp";
import { cn } from "@/lib/utils";
import { type EditStrings, multiEditStrings } from "./edit-input";
import { APP_TOOL_LABELS } from "./group-items";
import type { Item } from "./transcript-reducer";

// Results line up with the status icon's left edge, i.e. the summary's left padding.
const RESULT_MARGIN = "mt-1.5 mr-0 mb-2 ml-1.5";

/** What an MCP call was asked to do, on one line. */
function inputPreview(input: unknown): string {
  const subject = toolCallSubject(input);
  if (subject) return subject;
  if (!input || typeof input !== "object") return "";
  const values = Object.values(input as Record<string, unknown>);
  const text = values.find((v): v is string => typeof v === "string");
  return text ?? (values.length > 0 ? JSON.stringify(input) : "");
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function ToolRow({ item }: { item: Extract<Item, { kind: "tool" }> }) {
  const mcp = parseMcpToolName(item.tool);
  const appLabel = APP_TOOL_LABELS[item.tool];
  return (
    <details className="group/tool type-small">
      <summary className="group/summary flex cursor-pointer list-none items-center gap-2 rounded-(--radius-sm) py-1.5 pr-2.5 pl-1.5 text-muted-ink transition-[background-color] duration-(--duration-fast) ease-(--ease-out) hover:bg-surface-soft [&::-webkit-details-marker]:hidden">
        {item.status !== "ok" && (
          <span
            className={cn(
              "inline-flex size-5 shrink-0 items-center justify-center rounded-full",
              item.status === "error" ? "bg-warning-soft text-warning-ink" : "bg-surface-card text-muted-ink",
            )}
          >
            {item.status === "running" ? <SpinnerIcon size={12} /> : <XIcon size={12} />}
          </span>
        )}
        {mcp ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 text-[12.5px] font-semibold text-ink">
            <McpLogo server={mcp.server} />
            {mcp.tool}
          </span>
        ) : appLabel ? (
          <span className="min-w-0 truncate text-[12.5px] font-semibold text-ink">
            {item.summary ?? capitalize(appLabel)}
          </span>
        ) : (
          <span className="font-mono text-[12.5px] font-semibold text-ink">{item.tool}</span>
        )}
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted-soft">
          {mcp ? inputPreview(item.input) : appLabel ? "" : (item.summary ?? toolCallSubject(item.input) ?? "")}
        </span>
        <ChevronRightIcon
          size={12}
          className="shrink-0 opacity-0 transition-[rotate,opacity] duration-(--duration-fast) ease-(--ease-out) group-open/tool:rotate-90 group-open/tool:opacity-100 group-hover/summary:opacity-100"
        />
      </summary>
      {item.tool === "read_file" && item.status === "ok" ? (
        <FileExcerpt output={item.output} path={toolCallSubject(item.input) ?? ""} />
      ) : item.tool === "list_files" && item.status === "ok" ? (
        <FileTree className={RESULT_MARGIN} output={item.output} />
      ) : item.tool === "edit_file" && item.status === "ok" && editStrings(item.input) ? (
        <EditDiff input={editStrings(item.input)!} output={item.output} />
      ) : item.tool === "multi_edit" && item.status === "ok" && multiEditStrings(item.input).length > 0 ? (
        <EditDiff input={multiEditStrings(item.input)} output={item.output} />
      ) : (
        <CodePre className={RESULT_MARGIN}>{item.output || JSON.stringify(item.input, null, 2)}</CodePre>
      )}
    </details>
  );
}

export function editStrings(input: unknown): { oldString: string; newString: string } | null {
  if (!input || typeof input !== "object") return null;
  const { old_string, new_string } = input as Record<string, unknown>;
  if (typeof old_string !== "string" || typeof new_string !== "string") return null;
  return { oldString: old_string, newString: new_string };
}

/** The removed and added text of an edit_file call, or each edit of a multi_edit call, shown as -/+ lines. */
export function EditDiff({ input, output }: { input: EditStrings | EditStrings[]; output: string }) {
  const edits = Array.isArray(input) ? input : [input];
  const rows = edits.flatMap((edit, i) => [
    ...(i > 0 ? [{ sign: " ", text: "···" }] : []),
    ...edit.oldString.split("\n").map((text) => ({ sign: "-", text })),
    ...(edit.newString === "" ? [] : edit.newString.split("\n").map((text) => ({ sign: "+", text }))),
  ]);
  return (
    <div>
      <CodePre className={cn(RESULT_MARGIN, "px-0 whitespace-pre")}>
        {rows.map((row, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: static list of lines
            key={i}
            className={cn(
              "px-3.5",
              row.sign === "-" && "bg-error-soft text-error-ink",
              row.sign === "+" && "bg-success-soft text-success-ink",
              row.sign === " " && "text-muted-soft",
            )}
          >
            {row.sign} {row.text}
          </div>
        ))}
      </CodePre>
      {output && <p className={cn(RESULT_MARGIN, "type-caption text-muted-ink")}>{output}</p>}
    </div>
  );
}

const NUMBERED_LINE = /^\s*(\d+)\|(.*)$/;

/** read_file output is "    12|code" lines, optionally followed by a "[N more lines…]" note. */
export function FileExcerpt({ output, path }: { output: string; path: string }) {
  const lines = output.split("\n");
  const matches = lines.map((l) => NUMBERED_LINE.exec(l));
  const first = matches.findIndex(Boolean);
  if (first === -1) return <CodePre className={RESULT_MARGIN}>{output}</CodePre>;

  let end = first;
  while (end < matches.length && matches[end]) end++;
  const code = matches
    .slice(first, end)
    .map((m) => m![2])
    .join("\n");
  const note = lines.slice(end).join("\n").trim();

  return (
    <div>
      <CodeBlock
        className={RESULT_MARGIN}
        code={code}
        language={languageFor(path)}
        startingLineNumber={Number(matches[first]![1])}
      />
      {note && <p className={cn(RESULT_MARGIN, "type-caption text-muted-ink")}>{note}</p>}
    </div>
  );
}
