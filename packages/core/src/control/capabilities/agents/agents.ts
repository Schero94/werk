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
import {agentIdFor} from '../../loop/history.ts';
import type {ToolProvider} from '../providers.ts';
import {
  canSpawn,
  clip,
  defineTool,
  fail,
  ok,
  type SpawnContext,
  type ToolResult,
  toolFromDef,
} from '../tools/define-tool.ts';
import {builtinTools, type Tools} from '../tools/registry.ts';
import {readOnlyNamespaces, type ToolNamespace} from '../tools/tool-catalog.ts';

/** A kind of subagent: what it's for, how it's told to work, and what it may use. */
export interface AgentType {
  /** When the main agent should pick it, as the tool description lists it. */
  description: string;
  role: AgentRole;
  tools: Tools;
  /** It also gets the connected services' tools that only read, in a tool catalog of its own. */
  services?: boolean;
  maxSteps: number;
  /** What it may do without asking; it can't ask anyone. Read-only by default. */
  policy?: ApprovalPolicy;
}

const pick = (...names: string[]): Tools =>
  Object.fromEntries(names.map(n => [n, builtinTools[n]!]));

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
    tools: pick('read_file', 'list_files', 'search', 'run_command'),
    services: true,
    maxSteps: 200,
  },
};

/**
 * A subagent that may run commands and write files, so it can rerun a piece of work's proof from a clean start. It is
 * not in `AGENT_TYPES`: only threads that opt in through `AgentToolsOptions.extraTypes` (Factory work) can start it.
 * Under `auto`, what could do harm outside the workspace (a push, `rm -rf`) is refused, since it can't ask anyone.
 */
export const RUNNER_AGENT: AgentType = {
  description:
    'Runs things and checks them: reruns commands, tests and the app from a clean start, and writes its evidence to the files the task names. Unlike explore it can run any command and write files, so use it only to re-execute proof, never to make the change. Returns a report of what it ran and what happened.',
  role: {
    intro: SUBAGENT_INTRO,
    howToWork: `- You rerun and check: run the commands and drive the app the task names, from a clean start, and compare what happens with what was claimed. Don't fix the change itself; report what is wrong.
- Write evidence (logs, screenshots, notes) only to the folder the task names. Don't push, and don't delete anything you didn't create.
- Your final message is all the main agent gets: lead with agree or disagree, then for each claim say what you ran, what happened, and the file that shows it. Say what you couldn't run and why. Keep it under about 400 words.`,
  },
  tools: pick(
    'read_file',
    'list_files',
    'search',
    'run_command',
    'command_output',
    'command_stop',
    'write_file',
    'edit_file',
  ),
  services: true,
  maxSteps: 200,
  policy: 'auto',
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
  providerOptions?: ProviderOptions;
  /** `model`'s harness, from `resolveModel`. */
  modelHarness?: ModelHarness;
  /** Where subagents work; the parent session's sandbox by default. */
  sandbox?: Sandbox;
  /**
   * The connected services, as the parent's tool catalog has them. Subagents that work in services get each one's
   * read-only tools, allowed without asking; without this they work in the workspace only.
   */
  services?: readonly ToolNamespace[];
  /** Kinds of subagent only this session gets, on top of `AGENT_TYPES`. */
  extraTypes?: Record<string, AgentType>;
  store: AgentStore;
  /** The parent session's id; subagents of the same kind share a prompt cache key under it. */
  parentId: string;
  /** Subagents running at once; more wait for a free slot. */
  maxConcurrent?: number;
  /** How long one run may take before it stops, to be resumed if needed. */
  timeoutMs?: number;
}

const MAX_REPORT_CHARS = 20_000;
const DEFAULT_TIMEOUT_MS = 10 * 60_000;
const RESUME_MESSAGE =
  'You were interrupted before you finished. Carry on with the task from where you left off, then give your final report.';

const SECTION = `${SPAWN_AGENT} hands a task to a subagent that works in its own context and returns only its report, which keeps this conversation small. Several calls in one reply run in parallel.
- Use it for open-ended exploration across many files, or many records in a connected service ("how does X work", "find everything that uses Y", "what was decided about Z"), and for several independent questions at once.
- It costs far more than doing the work yourself: a subagent starts from nothing, rereads the project and makes its own model calls, often several times the tokens of a direct search or read. Spawn one only when it saves this conversation a lot of reading, or lets independent work run in parallel.
- Don't use it for what one read or search answers, when you already know where to look, or for anything that changes files or a service: subagents are read-only (of a service's tools they have only the ones its server marks as reading), and you make the changes.
- A subagent can't see this conversation. Brief it like a colleague who just walked in: the goal, what you already know, where to start, and what its report should contain.
- Its report is a lead, not a fact: check what you rely on before acting on it.
- Its report is notes for you, not your answer: don't paste it to the user. Work out what matters and say it in your own words, as Your reply describes.`;

/** The habit the main agent's "How to work" list gets while subagents are available. */
const HOW_TO_WORK = `Hand exploration that would mean reading across many files, or many records in a connected service, to subagents with ${SPAWN_AGENT}, and do small, targeted lookups yourself (see Subagents).`;

/** The `spawn_agent` tool and the system prompt section that says when to use it. */
export function agentTools(opts: AgentToolsOptions): ToolProvider {
  const limit = semaphore(opts.maxConcurrent ?? 4);
  const active = new Set<string>();
  const types = {...AGENT_TYPES, ...opts.extraTypes};
  const names = Object.keys(types) as [string, ...string[]];

  const spawnAgent = defineTool({
    description: `Run a subagent on a task. It works on its own and returns a report. Agent types:\n${Object.entries(
      types,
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
      const type = types[input.agent];
      if (!type)
        return fail(
          `No agent type "${input.agent}". Types: ${names.join(', ')}`,
        );
      const saved = input.resume ? opts.store.load(input.resume) : undefined;
      if (input.resume && !saved)
        return fail(
          `There's no saved subagent "${input.resume}". Start a new one instead.`,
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
    tools: {[SPAWN_AGENT]: toolFromDef(spawnAgent)},
    sections: [
      {
        slot: 'agents',
        title: 'Subagents',
        body: SECTION,
        howToWork: HOW_TO_WORK,
      },
    ],
  };
}

/** The connected services' read-only tools, for a kind of subagent that works in services, where there are any. */
function servicesFor(
  type: AgentType,
  opts: AgentToolsOptions,
): {deferred?: ToolNamespace[]} {
  return type.services && opts.services
    ? {deferred: readOnlyNamespaces(opts.services)}
    : {};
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
    maxSteps: type.maxSteps,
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
      report({type: 'agent.step', agentId: id, step: e.step});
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
