import {randomUUID} from 'node:crypto';

import {
  type AgentEventInput,
  type ApprovalPolicy,
  type CoreEvent,
  SPAWN_AGENT,
  type TurnStatus,
  toolCallSubject,
  type Usage,
} from '@n8n-loop/protocol';
import type {LanguageModel, ModelMessage, ToolResultPart} from 'ai';
import {z} from 'zod';

import type {Sandbox} from '../../../execution/sandbox.ts';
import type {AgentRole} from '../../../intelligence/context/system-prompt.ts';
import type {ModelHarness} from '../../../intelligence/models/harness/harness.ts';
import type {ProviderOptions} from '../../../intelligence/models/model-config.ts';
import {
  EDIT_FILE,
  LIST_FILES,
  MULTI_EDIT,
  READ_FILE,
  RUN_COMMAND,
  SEARCH,
  WRITE_FILE,
} from '../../../shared/tool-names.ts';
import {agentIdFor} from '../../loop/history.ts';
import type {ToolProvider} from '../providers.ts';
import {
  canSpawn,
  clip,
  toolFromDef,
  fail,
  ok,
  type SpawnContext,
  type ToolResult,
} from '../tools/define-tool.ts';
import {type ToolName, type Tools, tools} from '../tools/registry.ts';
import {readOnlyNamespaces, type ToolNamespace} from '../tools/tool-catalog.ts';

/** A kind of subagent: what it's for, how it's told to work, and what it may use. */
export interface AgentType {
  /** When the main agent should pick it, as the tool description lists it. */
  description: string;
  role: AgentRole;
  tools: Tools;
  /**
   * The connected services' tools it gets, in a tool catalog of its own: `read` only the ones that read, allowed without
   * asking; `all` every one, under its policy.
   */
  services?: 'read' | 'all';
  /** The most it may do without asking; the thread's own policy caps it. Read-only when absent. */
  policy?: ApprovalPolicy;
  /** It changes things, so it's offered only where the user lets subagents (`AgentToolsOptions.fullAgents`). */
  writes?: boolean;
  maxSteps: number;
}

const pick = (...names: ToolName[]): Tools =>
  Object.fromEntries(names.map(n => [n, tools[n]]));

const SUBAGENT_INTRO =
  "You are an n8n Loop subagent: the main agent handed you a task and is waiting for your report. You can't see its conversation or ask the user anything; all you know about the task is in the message you get.";

export const AGENT_TYPES: Record<string, AgentType> = {
  explore: {
    description:
      'Read-only research in the workspace and in connected services: finds where things are, how code works, what calls what, what a service holds. Returns a report with file:line references and links.',
    role: {
      intro: SUBAGENT_INTRO,
      howToWork: `- You are read-only: you find and read, you never change anything. Only read-only commands run (ls, cat, rg, git log/diff/show and the like), and of a connected service's tools you have only the ones that read.
- Search broadly first (list_files and search in the workspace; the tool catalog, when the context gives one, for a connected service), then read what matters. Call several tools in one reply when they don't depend on each other; they run at the same time.
- Stop as soon as you can answer. Don't read further than the task needs.
- Your final message is all the main agent gets, so make it the report: lead with the answer, cite places as path:line instead of pasting long code and records by their link or id, and say what you couldn't find or aren't sure of. Keep it under about 400 words unless the task asks for more.`,
    },
    tools: pick(READ_FILE, LIST_FILES, SEARCH, RUN_COMMAND),
    services: 'read',
    maxSteps: 200,
  },
  general: {
    description:
      "A full agent for a self-contained piece of work: it reads and edits files, runs commands and uses connected services, under this thread's approval policy (the user is asked where the policy says to). Returns a report of what it did.",
    role: {
      intro: SUBAGENT_INTRO,
      howToWork: `- You work under the thread's approval policy: edits, commands and service calls it doesn't allow on their own are put to the user, and what they reject comes back refused. Don't try to get round a refusal; say in your report what you couldn't do.
- Look before you act: read the files or records the task touches before changing them. Make focused changes in the style already there.
- Do only the task you were given. Other subagents may be working in the same workspace at the same time: keep to the files and records the task is about, and never revert changes you didn't make.
- In connected services, check something isn't there already before creating it. Don't send messages to people, delete, or change many things at once unless the task says to.
- Check your work where it landed: run the project's build, typecheck or tests when it has them, read back what you changed in a service.
- Your final message is all the main agent gets, so make it the report: lead with what you did or couldn't do, then what you changed (files as paths, records by their link or id) and how you checked it. Keep it under about 400 words unless the task asks for more.`,
    },
    tools: pick(
      READ_FILE,
      LIST_FILES,
      SEARCH,
      EDIT_FILE,
      MULTI_EDIT,
      WRITE_FILE,
      RUN_COMMAND,
    ),
    services: 'all',
    // As much as the thread may do, and no more.
    policy: 'yolo',
    writes: true,
    maxSteps: 200,
  },
};

/** A subagent's run, saved as it goes so it survives the app quitting or crashing and can be resumed. */
export interface AgentRecord {
  id: string;
  agent: string;
  description: string;
  task: string;
  /** The model it last ran on, by name. */
  model?: string;
  /** `running` while it works, and when the app stopped before it finished. */
  status: 'running' | TurnStatus;
  history: ModelMessage[];
  /** Results already in for the reply it was working through when last saved. */
  pending: ToolResultPart[];
  /** Its own transcript. */
  events: CoreEvent[];
  /** Its final message, once it finished. */
  report?: string;
  error?: string;
  /** Tokens over all its runs. */
  usage: Usage;
  startedAt: number;
  updatedAt: number;
}

/** Where subagent records are kept. Saving should be atomic: a crash leaves the old record or the new one. */
export interface AgentStore {
  load(id: string): AgentRecord | undefined;
  save(record: AgentRecord): void;
}

/** Keeps records for as long as the process runs, e.g. in tests. */
export class MemoryAgentStore implements AgentStore {
  private readonly records = new Map<string, AgentRecord>();
  load(id: string): AgentRecord | undefined {
    const r = this.records.get(id);

    return r && structuredClone(r);
  }
  save(record: AgentRecord): void {
    this.records.set(record.id, structuredClone(record));
  }
}

export interface AgentToolsOptions {
  /** The model subagents run on; the parent session's by default. */
  model?: LanguageModel;
  /** `model`'s name as people know it, e.g. "Claude Sonnet 4.5", for showing which model a subagent ran on. */
  modelName?: string;
  /** `model`'s id, e.g. "anthropic/claude-sonnet-4-5", put on each step so the usage page prices it at its rates. */
  modelId?: string;
  providerOptions?: ProviderOptions;
  /** `model`'s harness, from `resolveModel`. */
  modelHarness?: ModelHarness;
  /** Where subagents work; the parent session's sandbox by default. */
  sandbox?: Sandbox;
  /**
   * The connected services, as the parent's tool catalog has them. Read-only subagents get each one's read-only tools,
   * allowed without asking; full ones get them all. Without this they work in the workspace only.
   */
  services?: readonly ToolNamespace[];
  /**
   * Also offer subagents that change things (`AgentType.writes`), under the thread's approval policy. Off by default:
   * subagents only read.
   */
  fullAgents?: boolean;
  store: AgentStore;
  /** The parent session's id; subagents of the same kind share a prompt cache key under it. */
  parentId: string;
  /** Subagents running at once; more wait for a free slot. */
  maxConcurrent?: number;
  /** Model calls one run may make before it stops, to be resumed if needed; each type's own `maxSteps` by default. */
  maxSteps?: number;
  /** How long one run may take before it stops, to be resumed if needed; 10 minutes by default. */
  timeoutMs?: number;
}

const MAX_REPORT_CHARS = 20_000;
const DEFAULT_TIMEOUT_MS = 10 * 60_000;
const RESUME_MESSAGE =
  'You were interrupted before you finished. Carry on with the task from where you left off, then give your final report.';

/** What subagents may change, as the section tells the main agent: nothing, or with full agents offered, what `general` may. */
const READ_ONLY_LINE = `- Don't use it for what one read or search answers, when you already know where to look, or for anything that changes files or a service: subagents are read-only (of a service's tools they have only the ones its server marks as reading), and you make the changes.`;
const FULL_AGENT_LINES = `- Don't use it for what one read or search answers, or when you already know where to look.
- explore subagents are read-only (of a service's tools they have only the ones its server marks as reading). A general subagent can change files and services under this thread's approval policy, and the user is asked where the policy says to: use it for a self-contained piece of work you can brief completely, such as a change confined to one area, or tasks independent of each other in parallel. Never run two at once on the same files.
- You answer for what a general subagent changed: check its work (read the diff, run the checks) before you report it.`;

const section = (
  changes: string,
) => `${SPAWN_AGENT} hands a task to a subagent that works in its own context and returns only its report, which keeps this conversation small. Several calls in one reply run in parallel.
- Use it for open-ended exploration across many files, or many records in a connected service ("how does X work", "find everything that uses Y", "what was decided about Z"), and for several independent questions at once.
- It costs far more than doing the work yourself: a subagent starts from nothing, rereads the project and makes its own model calls, often several times the tokens of a direct search or read. Spawn one only when it saves this conversation a lot of reading, or lets independent work run in parallel.
${changes}
- A subagent can't see this conversation. Brief it like a colleague who just walked in: the goal, what you already know, where to start, and what its report should contain.
- Its report is a lead, not a fact: check what you rely on before acting on it.
- Its report is notes for you, not your answer: don't paste it to the user. Work out what matters and say it in your own words, as Your reply describes.`;

/** The habit the main agent's "How to work" list gets while subagents are available. */
const HOW_TO_WORK = `Hand exploration that would mean reading across many files, or many records in a connected service, to subagents with ${SPAWN_AGENT}, and do small, targeted lookups yourself (see Subagents).`;

/** The `spawn_agent` tool and the system prompt section that says when to use it. */
export function agentTools(opts: AgentToolsOptions): ToolProvider {
  const limit = semaphore(opts.maxConcurrent ?? 4);
  const active = new Set<string>();
  const offered: Record<string, AgentType> = Object.fromEntries(
    Object.entries(AGENT_TYPES).filter(([, t]) => !t.writes || opts.fullAgents),
  );

  const names = Object.keys(offered) as [string, ...string[]];

  const spawnAgent = toolFromDef({
    description: `Run a subagent on a task. It works on its own and returns a report. Agent types:\n${Object.entries(
      offered,
    )
      .map(([name, t]) => `- ${name}: ${t.description}`)
      .join('\n')}`,
    concurrent: true,
    schema: z.object({
      agent: z.enum(names).default('explore').describe('The kind of subagent'),
      description: z
        .string()
        .min(1)
        .max(100)
        .describe("What it's doing in 3-8 words, shown to the user"),
      task: z
        .string()
        .min(1)
        .describe(
          'The full brief: goal, what you already know, where to look, and what the report should contain',
        ),
      resume: z
        .string()
        .optional()
        .describe(
          'The id of an interrupted subagent to continue instead of starting a new one, as given when it stopped',
        ),
    }),
    async run(input, ctx) {
      const saved = input.resume ? opts.store.load(input.resume) : undefined;
      if (input.resume && !saved)
        return fail(
          `There's no saved subagent "${input.resume}". Start a new one instead.`,
        );
      // A resumed subagent goes on as the kind it started as, if that's still offered.
      const kind = saved?.agent ?? input.agent;
      const type = Object.hasOwn(offered, kind) ? offered[kind] : undefined;
      if (!type)
        return fail(
          AGENT_TYPES[kind]
            ? `"${kind}" subagents are turned off in settings: subagents may only read. Types: ${names.join(', ')}`
            : `No agent type "${kind}". Types: ${names.join(', ')}`,
        );
      const id = saved?.id ?? agentIdFor(ctx.callId ?? randomUUID());
      if (active.has(id)) return fail(`Subagent ${id} is already running.`);
      if (!canSpawn(ctx)) return fail("This session can't start subagents.");
      const report = (e: AgentEventInput) => ctx.onAgent(e);

      // It finished before the app stopped; its report was saved, so there's nothing to redo or pay for again.
      if (saved?.status === 'completed' && saved.report !== undefined) {
        report({
          type: 'agent.started',
          agentId: id,
          agent: saved.agent,
          description: saved.description,
          task: saved.task,
          resumed: true,
          // The model that wrote the report, not the one that would run it now.
          ...(saved.model ? {model: saved.model} : {}),
        });

        report({
          type: 'agent.finished',
          agentId: id,
          status: 'completed',
          usage: {inputTokens: 0, outputTokens: 0},
          durationMs: 0,
        });

        return ok(
          clip(saved.report, MAX_REPORT_CHARS),
          `${saved.description} (saved report)`,
        );
      }

      active.add(id);

      try {
        await limit.acquire(ctx.signal);
      } catch {
        active.delete(id);

        return fail('Cancelled before the subagent started.');
      }

      try {
        return await runAgent(opts, type, input, saved, id, ctx, report);
      } finally {
        limit.release();
        active.delete(id);
      }
    },
  });

  return {
    tools: {[SPAWN_AGENT]: spawnAgent},
    sections: [
      {
        slot: 'agents',
        title: 'Subagents',
        body: section(opts.fullAgents ? FULL_AGENT_LINES : READ_ONLY_LINE),
        howToWork: HOW_TO_WORK,
      },
    ],
  };
}

/** The connected services' tools a kind of subagent that works in services gets, where there are any. */
function servicesFor(
  type: AgentType,
  opts: AgentToolsOptions,
): {deferred?: ToolNamespace[]} {
  if (!type.services || !opts.services) return {};

  return {
    deferred:
      type.services === 'all'
        ? [...opts.services]
        : readOnlyNamespaces(opts.services),
  };
}

async function runAgent(
  opts: AgentToolsOptions,
  type: AgentType,
  input: {agent: string; description: string; task: string},
  saved: AgentRecord | undefined,
  id: string,
  ctx: SpawnContext,
  report: (e: AgentEventInput) => void,
): Promise<ToolResult> {
  const now = Date.now();
  const record: AgentRecord = saved ?? {
    id,
    agent: input.agent,
    description: input.description,
    task: input.task,
    status: 'running',
    history: [],
    pending: [],
    events: [],
    usage: {inputTokens: 0, outputTokens: 0},
    startedAt: now,
    updatedAt: now,
  };

  record.status = 'running';
  // A resumed run may be on a different model than before, if the thread's model changed meanwhile.
  if (opts.modelName) record.model = opts.modelName;

  const save = () => {
    record.updatedAt = Date.now();
    opts.store.save(record);
  };

  save();

  const history = [...record.history];
  if (record.pending.length)
    history.push({role: 'tool', content: record.pending});
  const child = ctx.spawn({
    id,
    ...(opts.model ? {model: opts.model} : {}),
    ...(opts.providerOptions ? {providerOptions: opts.providerOptions} : {}),
    ...(opts.modelHarness ? {modelHarness: opts.modelHarness} : {}),
    ...(opts.sandbox ? {sandbox: opts.sandbox} : {}),
    policy: type.policy ?? 'read-only',
    maxSteps: opts.maxSteps ?? type.maxSteps,
    tools: type.tools,
    ...servicesFor(type, opts),
    role: type.role,
    cacheKey: `${opts.parentId}:${record.agent}`,
    history,
    firstSeq: (record.events.at(-1)?.seq ?? -1) + 1,
    onEvent: e => {
      record.events.push(e);
      forward(e);
    },
    // Records are small enough to save whole, so the checkpoint's split doesn't matter; only its pending results do.
    onCheckpoint: c => {
      record.history = [...child.history];
      record.pending = c.pending;
      save();
    },
  });

  // The parent sees the child's tool calls and token use, not its text.
  const tools = new Map<string, string>();

  function forward(e: CoreEvent): void {
    // A call still being written is reported once it runs, with what it acts on.
    if (e.type === 'tool.started' && !('input' in e)) return;

    if (e.type === 'tool.started') {
      tools.set(e.callId, e.tool);
      const subject = toolCallSubject(e.input);
      report({
        type: 'agent.tool',
        agentId: id,
        toolCallId: e.callId,
        tool: e.tool,
        ...(subject ? {subject} : {}),
        status: 'running',
      });
    } else if (e.type === 'tool.finished') {
      report({
        type: 'agent.tool',
        agentId: id,
        toolCallId: e.callId,
        tool: tools.get(e.callId) ?? '',
        status: e.ok ? 'ok' : 'error',
        summary: e.summary,
      });
    } else if (e.type === 'context.updated' && e.step) {
      report({
        type: 'agent.step',
        agentId: id,
        step: e.step,
        ...(opts.modelId ? {model: opts.modelId} : {}),
      });
    }
  }

  report({
    type: 'agent.started',
    agentId: id,
    agent: record.agent,
    description: record.description,
    task: record.task,
    ...(saved ? {resumed: true} : {}),
    ...(record.model ? {model: record.model} : {}),
  });

  const timeout = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const result = await child.run(
    saved ? RESUME_MESSAGE : record.task,
    AbortSignal.any([ctx.signal, timeout]),
  );

  const timedOut = timeout.aborted && !ctx.signal.aborted;

  record.usage.inputTokens += result.usage.inputTokens;
  record.usage.outputTokens += result.usage.outputTokens;
  record.history = [...child.history];
  record.pending = [];
  record.status = result.status;
  if (result.status === 'completed') record.report = result.text;
  if (result.error) record.error = result.error;
  save();
  report({
    type: 'agent.finished',
    agentId: id,
    status: result.status,
    usage: result.usage,
    durationMs: result.durationMs,
  });

  if (result.status === 'completed') {
    return ok(
      clip(
        result.text || '(The subagent finished without a report.)',
        MAX_REPORT_CHARS,
      ),
      record.description,
    );
  }

  const why = timedOut
    ? 'it ran out of time'
    : result.status === 'step-limit'
      ? 'it used all its steps'
      : result.status === 'cancelled'
        ? 'it was cancelled'
        : `it failed: ${result.error ?? 'unknown error'}`;

  return {
    ok: false,
    output: [
      `The subagent stopped before finishing: ${why}. Its progress was saved; call ${SPAWN_AGENT} with resume: "${id}" to let it continue.`,
      `Its last notes:\n${result.text ? clip(result.text, MAX_REPORT_CHARS) : '(none)'}`,
    ].join('\n\n'),
    summary: `${record.description}: stopped, ${why}`,
  };
}

/** At most `n` holders at once; the rest wait in order. */
function semaphore(n: number) {
  let free = n;
  const waiting: (() => void)[] = [];

  return {
    acquire(signal: AbortSignal): Promise<void> {
      if (signal.aborted) return Promise.reject(new Error('aborted'));

      if (free > 0) {
        free--;

        return Promise.resolve();
      }

      return new Promise((resolve, reject) => {
        const go = () => {
          signal.removeEventListener('abort', stop);
          resolve();
        };

        const stop = () => {
          waiting.splice(waiting.indexOf(go), 1);
          reject(new Error('aborted'));
        };

        waiting.push(go);
        signal.addEventListener('abort', stop, {once: true});
      });
    },
    release(): void {
      const next = waiting.shift();
      if (next) next();
      else free++;
    },
  };
}
