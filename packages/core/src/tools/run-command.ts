import { z } from "zod";
import { decideExec } from "../policy/approval-policy.ts";
import { defineTool } from "./define-tool.ts";

/** Commands whose exit code 1 is an answer ("differ", "no match", "false"), not an error; 2 and up still are. */
const ANSWERS_WITH_ONE = new Set(["cmp", "diff", "grep", "egrep", "fgrep", "rg", "test", "[", "[["]);

/**
 * The program the last simple command in a shell line runs, whose exit code is the line's: "cmp" in
 * `head a; cmp a b`. Separators inside quotes don't count, leading VAR=value assignments are skipped, and
 * null comes back when it can't tell, e.g. a negated `! grep` or a line ending in a subshell.
 */
export function lastProgram(command: string): string | null {
  let start = 0;
  let quote: string | null = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = null;
    } else if (c === "\\") i++;
    else if (c === "'" || c === '"') quote = c;
    else if (c === ";" || c === "&" || c === "|" || c === "\n") start = i + 1;
  }
  const words = command.slice(start).trim().split(/\s+/);
  const first = words.find((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
  if (!first || first === "!" || /[(){}]/.test(first)) return null;
  return first.slice(first.lastIndexOf("/") + 1);
}

/** Whether a finished command counts as a success: exit 0, or exit 1 from a program that answers with it. */
export function commandSucceeded(command: string, exitCode: number | null): boolean {
  if (exitCode === 0) return true;
  return exitCode === 1 && ANSWERS_WITH_ONE.has(lastProgram(command) ?? "");
}

export const runCommand = defineTool({
  description:
    "Run a shell command and return its combined stdout/stderr and exit code. " +
    "Use for builds, tests, git and package managers. Commands are non-interactive.",
  schema: z.object({
    command: z.string().min(1),
    cwd: z.string().optional().describe("Workspace directory to run in (default: the first workspace folder)"),
    timeout_ms: z.number().int().min(1000).max(600_000).optional(),
  }),
  async approval({ command }, { policy }) {
    return { decision: decideExec(policy, command), action: { kind: "exec", command } };
  },
  async run({ command, cwd, timeout_ms }, { sandbox, signal, onOutput }) {
    const r = await sandbox.exec(command, { cwd, timeoutMs: timeout_ms, signal, onChunk: onOutput });
    const status = r.timedOut ? "timed out" : `exit code ${r.exitCode}`;
    const output = `${r.output || "(no output)"}\n\n[${status}]`;
    return { ok: !r.timedOut && commandSucceeded(command, r.exitCode), output, summary: `\`${command}\` → ${status}` };
  },
});
