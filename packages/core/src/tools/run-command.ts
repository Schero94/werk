import { z } from "zod";
import { decideExec } from "../policy/approval-policy.ts";
import { defineTool } from "./define-tool.ts";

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
    // The call fails only if it couldn't run the command to the end; the command's own exit code is its result.
    return { ok: !r.timedOut, output, summary: `\`${command}\` → ${status}` };
  },
});
