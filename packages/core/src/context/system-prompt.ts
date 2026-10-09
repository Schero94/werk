import { readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ApprovalPolicy } from "@rokura/protocol";
import type { Sandbox } from "@rokura/sandbox";

const INSTRUCTION_FILES = ["AGENTS.md", "CLAUDE.md", ".cursorrules"];
const MAX_INSTRUCTIONS_CHARS = 20_000;

/** Where sections from outside the base prompt go, in prompt order: after the workspace, before project instructions. */
const SLOTS = ["agents", "skills", "mcp", "ask", "app"] as const;
export type PromptSlot = (typeof SLOTS)[number];

/** A system prompt section from a source of extra tools, such as MCP servers. */
export interface PromptSection {
  slot: PromptSlot;
  /** Heading, without the leading `#`. */
  title: string;
  body: string;
  /**
   * A bullet for "How to work", without the leading "- ", for habits that only apply while these tools are offered.
   * It goes right after the first bullet, which is about exploring the code.
   */
  howToWork?: string;
}

export interface SystemPrompt {
  prompt: string;
  /** Characters contributed by project instruction files (AGENTS.md and the like). */
  instructionChars: number;
}

/** Who the agent is and how it works, in place of the main agent's; subagents have their own. */
export interface AgentRole {
  intro: string;
  howToWork: string;
  /** How to write the final message, for agents that answer the user. */
  reply?: string;
}

const INTRO =
  "You are Rokura, a coding agent working inside the user's repository. You read code, make changes and run commands using the tools provided.";

const HOW_TO_WORK = `- Explore before editing: use list_files, search and read_file to understand the relevant code. Never guess at file contents.
- Make focused changes that match the existing style.
- Edit files with the edit tools: edit_file for one change, multi_edit for several changes in the same file, write_file only to create a file or replace it entirely. Read a file before editing it.
- Don't change files through run_command: no sed -i, no scripts that rewrite files, no redirects or heredocs. Use run_command for builds, tests, linters, git and package managers.
- After changing code, verify it: run the project's build, typecheck, linter or tests when they exist.
- If a tool call fails, read the error and adjust instead of repeating the same call.
- If the request is ambiguous or risky, ask the user instead of guessing.`;

const REPLY = `Your final message is read by someone who didn't watch you work. Write it for them:
- Lead with the answer or outcome in a sentence or two of plain language.
- For each problem, say what goes wrong in practice and why, then the fix, in a few sentences. Explain it the way you would to a colleague, not as a list of symbols.
- Cite files, functions and line numbers only where they help the reader act; one reference per point is usually enough.
- Keep it short and flat: short paragraphs or a simple list, no nested lists, and no headings unless the reply is long. Leave out details that don't change what the user should do.
- Aim for under about 250 words. Go longer only when the user asked for depth or the task needs it, such as a review with several real problems, and even then keep each point to a few sentences.
- Say once, briefly, what you didn't check or aren't sure of, instead of hedging every point.
- After changing code, say what you changed and how you verified it.`;

const INSTRUCTIONS_PREAMBLE =
  "These come from the project's own files. Follow them; where they conflict with the guidance above, they win.";

export async function buildSystemPrompt(
  sandbox: Sandbox,
  policy: ApprovalPolicy,
  extra: readonly PromptSection[] = [],
  role: AgentRole = { intro: INTRO, howToWork: HOW_TO_WORK, reply: REPLY },
): Promise<SystemPrompt> {
  const mounts = sandbox.mounts;
  const multi = mounts.length > 1;
  const folders = await Promise.all(
    mounts.map(async (m) => {
      const prefix = multi ? `${m.name}/` : "";
      const [entries, instructions] = await Promise.all([listTopLevel(m.path), readInstructions(m.path, prefix)]);
      return { prefix, entries, instructions };
    }),
  );
  const topLevel = multi ? folders.map((f) => `## ${f.prefix}\n${f.entries}`).join("\n\n") : folders[0]!.entries;
  const instructions = folders
    .map((f) => f.instructions)
    .filter(Boolean)
    .join("\n\n")
    .slice(0, MAX_INSTRUCTIONS_CHARS);
  const first = mounts[0]!;
  const workspace = multi
    ? [
        "- Workspace folders:",
        ...mounts.map((m) => `  - ${m.name}/ (${m.path})`),
        `- Paths start with a folder name, e.g. ${first.name}/README.md. The workspace root itself only holds these folders.`,
        `- Shell commands run in ${first.name}/ unless you pass cwd.`,
      ].join("\n")
    : `- Workspace root: ${first.path}\n- All paths are relative to the workspace root.`;
  const environment = `${workspace}
- Platform: ${process.platform} (${os.release()}), shell commands run via ${process.platform === "win32" ? "cmd.exe" : (process.env.SHELL ?? "/bin/sh")}
- Sandbox: ${sandbox.description}
- Approval policy: ${policy}${policy === "read-only" ? " (file writes and non-read-only commands will be rejected)" : ""}`;

  const [firstHabit, ...habits] = role.howToWork.split("\n");
  const extraHabits = extra.flatMap((s) => (s.howToWork ? [`- ${s.howToWork}`] : []));
  const howToWork = [firstHabit, ...extraHabits, ...habits].join("\n");

  const sections: { title: string; body: string }[] = [
    { title: "How to work", body: howToWork },
    ...(role.reply ? [{ title: "Your reply", body: role.reply }] : []),
    { title: "Environment", body: environment },
    { title: "Top-level entries", body: topLevel },
    ...[...extra].sort((a, b) => SLOTS.indexOf(a.slot) - SLOTS.indexOf(b.slot)),
  ];
  if (instructions) sections.push({ title: "Project instructions", body: `${INSTRUCTIONS_PREAMBLE}\n${instructions}` });

  const prompt = [role.intro, ...sections.map((s) => `# ${s.title}\n${s.body}`)].join("\n\n");
  return { prompt, instructionChars: instructions.length };
}

async function listTopLevel(root: string): Promise<string> {
  const entries = await readdir(root, { withFileTypes: true });
  return (
    entries
      .filter((e) => e.name !== ".git" && e.name !== "node_modules")
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
      .sort()
      .slice(0, 100)
      .join("\n") || "(empty)"
  );
}

async function readInstructions(root: string, prefix: string): Promise<string> {
  const parts: string[] = [];
  for (const name of INSTRUCTION_FILES) {
    try {
      const text = await readFile(path.join(root, name), "utf8");
      parts.push(`## ${prefix}${name}\n${text.trim()}`);
    } catch {}
  }
  return parts.join("\n\n");
}
