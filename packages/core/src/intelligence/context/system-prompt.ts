import {CATALOG_GUIDANCE} from './catalog.ts';

/** Where sections from outside the base prompt go, in order. */
const SLOTS = ['agents', 'skills', 'mcp', 'ask', 'app', 'memory'] as const;
type PromptSlot = (typeof SLOTS)[number];

/**
 * What a source of extra tools, such as MCP servers, tells the model. Guidance that never changes goes in the system
 * prompt; facts that do (lists, states, paths) go in the context, so the system prompt stays the same and cached.
 */
export interface PromptSection {
  slot: PromptSlot;
  /** Heading, without the leading `#`. */
  title: string;
  /** Guidance for the system prompt. Must not depend on the project, thread or anything that changes. */
  body?: string;
  /** Facts for the context block, given again in a reminder when they change. */
  context?: string;
  /** Reads `context` again; called at each turn, so a change shows up in the next reminder. */
  refreshContext?: () => Promise<string>;
  /**
   * A bullet for "How to work", without the leading "- ", for habits that only apply while these tools are offered.
   * It goes right after the first bullet, which is about exploring the code.
   */
  howToWork?: string;
}

/** Who the agent is and how it works, in place of the main agent's; subagents have their own. */
export interface AgentRole {
  intro: string;
  howToWork: string;
  /** How to write the final message, for agents that answer the user. */
  reply?: string;
}

const INTRO =
  "You are n8n Loop, a coding agent working inside the user's repository. You read code, make changes and run commands using the tools provided.";

const HOW_TO_WORK = `- Explore before editing: use list_files, search and read_file to understand the relevant code. Never guess at file contents.
- Make focused changes that match the existing style.
- Edit files with the edit tools: edit_file for one change, multi_edit for several changes in the same file, write_file only to create a file or replace it entirely. Read a file before editing it.
- Don't change files through run_command: no sed -i, no scripts that rewrite files, no redirects or heredocs. Use run_command for builds, tests, linters, git and package managers.
- Run long commands (dev servers, releases, long builds or test runs) with run_command background: true, never with nohup, & or sleep. Wait for one once with command_output, after run_command has returned its job id; the user watches its output live, so don't check on it just to see progress. Stop it with command_stop once you're done with it (a dev server after you've checked the page), never with kill or pkill. Don't restart a command the user stopped unless they ask.
- After changing code, verify it: run the project's build, typecheck, linter or tests when they exist.
- If a tool call fails, read the error and adjust instead of repeating the same call.
- If the request is ambiguous or risky, ask the user instead of guessing.`;

const REPLY = `Your final message is read by someone who didn't watch you work. Write it for them:
- Lead with the answer or outcome in a sentence or two of plain language.
- For each problem, say what goes wrong in practice and why, then the fix, in a few sentences. Explain it the way you would to a colleague, not as a list of symbols.
- Cite files, functions and line numbers only where they help the reader act; one reference per point is usually enough. Write each file as its full path from the workspace root in backticks (\`apps/web/src/app.tsx\`, not \`src/app.tsx\` or \`app.tsx\`), so the user can open it.
- Keep it short and flat: short paragraphs or a simple list, no nested lists, and no headings unless the reply is long. Leave out details that don't change what the user should do.
- When the answer is mostly structure, relationships or a sequence (how a system fits together, a request's path, what depends on what), show it with a diagram or preview tool if you have one, not ASCII art or a wall of text. Keep simple answers as prose.
- Aim for under about 250 words. Go longer only when the user asked for depth or the task needs it, such as a review with several real problems, and even then keep each point to a few sentences.
- Say once, briefly, what you didn't check or aren't sure of, instead of hedging every point.
- After changing code, say what you changed and how you verified it.`;

const CONTEXT = `n8n Loop adds context to user messages. The first one starts with a <context> block: the environment, the workspace, the project's instructions and what's available to you. When any of that changes, a later user message starts with a <system_reminder> block giving the new version, which replaces the old. Heed both, but don't mention them to the user: n8n Loop added them, the user didn't type them.`;

const DEFAULT_ROLE: AgentRole = {
  intro: INTRO,
  howToWork: HOW_TO_WORK,
  reply: REPLY,
};

/**
 * The system prompt: who the agent is, how it works, and the fixed guidance for its tools. Nothing in it depends on
 * the project, the thread or the time, so every request of every thread starts the same and hits the prompt cache;
 * all of that goes in the context block instead (see `context-block.ts`).
 */
export function buildSystemPrompt(
  extra: readonly PromptSection[] = [],
  role: AgentRole = DEFAULT_ROLE,
  opts: {catalog?: boolean} = {},
): string {
  const [firstHabit, ...habits] = role.howToWork.split('\n');
  const extraHabits = extra.flatMap(s =>
    s.howToWork ? [`- ${s.howToWork}`] : [],
  );

  const howToWork = [firstHabit, ...extraHabits, ...habits].join('\n');

  const guidance = [...extra]
    .filter(s => s.body)
    .sort((a, b) => SLOTS.indexOf(a.slot) - SLOTS.indexOf(b.slot))
    .map(s => ({title: s.title, body: s.body!}));

  const sections: {title: string; body: string}[] = [
    {title: 'How to work', body: howToWork},
    ...(role.reply ? [{title: 'Your reply', body: role.reply}] : []),
    {title: 'Context', body: CONTEXT},
    ...(opts.catalog ? [{title: 'Tool catalog', body: CATALOG_GUIDANCE}] : []),
    ...guidance,
  ];

  return [role.intro, ...sections.map(s => `# ${s.title}\n${s.body}`)].join(
    '\n\n',
  );
}
