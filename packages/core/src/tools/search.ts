import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { defineTool, fail, ok } from "./define-tool.ts";
import { isToolOutput, spillLargeOutput } from "./tool-output.ts";

const execFileAsync = promisify(execFile);

export const search = defineTool({
  description:
    "Search file contents with a regular expression (ripgrep syntax). Returns matching lines with paths and line numbers.",
  concurrent: true,
  schema: z.object({
    pattern: z.string(),
    path: z.string().optional().describe("File or directory to search (default: workspace root)"),
    glob: z.string().optional().describe("Only search files matching this glob, e.g. '*.ts'"),
    ignore_case: z.boolean().optional(),
  }),
  async run({ pattern, path: p = ".", glob, ignore_case }, { sandbox, signal, callId }) {
    const args = [
      "-n",
      "--no-heading",
      "--with-filename",
      "--color=never",
      "--max-columns=300",
      "-g",
      "!.git",
      "--hidden",
    ];
    if (ignore_case) args.push("-i");
    if (glob) args.push("-g", glob);
    const multi = sandbox.mounts.length > 1;
    let stdout = "";
    // A saved tool output, outside the workspace, is searched where it is.
    const targets = (await isToolOutput(p))
      ? [{ cwd: path.dirname(p), target: path.basename(p), name: "" }]
      : sandbox.locate(p).map(({ mount, abs }) => ({
          cwd: mount.path,
          target: path.relative(mount.path, abs) || ".",
          name: mount.name,
        }));
    for (const { cwd, target, name } of targets) {
      try {
        const r = await execFileAsync("rg", [...args, "-e", pattern, target], {
          cwd,
          signal,
          maxBuffer: 16 * 1024 * 1024,
        });
        stdout += multi && name ? r.stdout.replace(/^(?:\.\/)?(?=.)/gm, `${name}/`) : r.stdout;
      } catch (err) {
        const e = err as { code?: unknown; stderr?: string };
        // rg exits 1 when nothing matches.
        if (e.code === 1) continue;
        if (e.code === "ENOENT") return fail("ripgrep (rg) is not installed");
        // ripgrep ran but reported a problem, such as a missing path: that's the search's result, not a failed call.
        if (typeof e.code === "number") {
          const message = e.stderr?.trim() || `ripgrep exited with code ${e.code}`;
          return ok(`Error: ${message}`, message);
        }
        return fail(e.stderr?.trim() || String(err));
      }
    }
    if (!stdout) return ok("(no matches)", `No matches for /${pattern}/`);
    const count = stdout.split("\n").filter(Boolean).length;
    // Many matches are saved whole rather than cut off, so the model can narrow them down without searching again.
    return ok(await spillLargeOutput(stdout, { id: callId }), `Found ${count} matches for /${pattern}/`);
  },
});
