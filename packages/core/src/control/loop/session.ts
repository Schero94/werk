import {randomUUID} from 'node:crypto';

import {
  type ApprovalPolicy,
  type Attachment,
  ClientMsg,
  type CoreEvent,
  type CoreEventInput,
  type MessageIntent,
  type PendingAction,
  type PermissionRule,
  STEERED,
  type TurnRuntime,
  type TurnStatus,
  type Usage,
} from '@n8n-loop/protocol';
import {
  APICallError,
  type LanguageModel,
  type ModelMessage,
  RetryError,
  streamText,
  type ToolResultPart,
} from 'ai';

import {type Jobs, jobNotes} from '../../execution/jobs.ts';
import type {Sandbox} from '../../execution/sandbox.ts';
import {isToolOutput} from '../../execution/tool-output.ts';
import {
  type AttachmentReader,
  type ModelInputs,
  resolveAttachments,
  toolImageOutput,
  userContent,
} from '../../intelligence/attachments.ts';
import {
  announcedContext,
  buildContext,
  type ContextSection,
  renderContext,
  renderNotes,
  renderReminder,
  stateOf,
  withContextState,
} from '../../intelligence/context/context-block.ts';
import {
  contextBreakdown,
  type PromptSizes,
  promptSizes,
  textLength,
  toolSizes,
} from '../../intelligence/context/context-breakdown.ts';
import {
  appendToResults,
  contextWindowNotes,
  NoteLedger,
  type NoteMoment,
  type NoteSource,
  type NoteSubject,
  stepBudgetNotes,
  toldIn,
  withTold,
} from '../../intelligence/context/notes.ts';
import {
  type AgentRole,
  buildSystemPrompt,
} from '../../intelligence/context/system-prompt.ts';
import {workspaceWatch} from '../../intelligence/context/workspace-watch.ts';
import {
  changedFiles,
  hashFiles,
  latestObservation,
  latestResume,
  type MemoryEvent,
  type MemoryModel,
  modelView,
  observe,
  resumeFrom,
  touchedFiles,
  withObservation,
  withResume,
  withTime,
} from '../../intelligence/memory/index.ts';
import type {
  CallInfo,
  MemoryPolicy,
  ModelHarness,
} from '../../intelligence/models/harness/harness.ts';
import {baseModelHarness} from '../../intelligence/models/harness/registry.ts';
import type {ProviderOptions} from '../../intelligence/models/model-config.ts';
import {modelToolSet} from '../../intelligence/tool-view.ts';
import {MEMORY_EVENT, OUTPUT, PART, ROLE} from '../../shared/constants.ts';
import {wellFormedDeep} from '../../shared/text.ts';
import {historyTool} from '../capabilities/history-tool.ts';
import {
  assembleTools,
  NO_PROVIDER,
  type ToolProvider,
} from '../capabilities/providers.ts';
import {
  type Gate,
  type PolicyContext,
  type SpawnContext,
  specsOf,
  type Tool,
  type ToolImage,
  type ToolResult,
} from '../capabilities/tools/define-tool.ts';
import {builtinTools, type Tools} from '../capabilities/tools/registry.ts';
import {decideExternal} from '../policy/approval-policy.ts';
import {
  checkRules,
  type Permissions,
  suggestRules,
} from '../policy/permission-rules.ts';
import {
  closeUnansweredCalls,
  dropSignedThinking,
  lastAssistantText,
} from './history.ts';
import {
  applyGates,
  chain,
  type Middleware,
  type ToolCallInfo,
} from './middleware.ts';
import type {Checkpoint, ChildOptions, ChildRun, TurnResult} from './types.ts';

export type {TurnResult} from './types.ts';

/**
 * When to write observations and resume from them, over the model harness's policy; see memory/index.ts. Without a
 * known context window, the shares never apply: turns aren't observed (unless one would overrun), the log is never
 * reflected, and an expired cache always resumes from what observations there are.
 */
export interface MemoryOptions extends Partial<MemoryPolicy> {
  /** The model the Observer and Reflector run on; the session's own by default. A cheap, fast one is best. */
  model?: MemoryModel;
  /** Long-term memory as rendered for the prompt, shown to the Observer so it doesn't suggest keeping it again. */
  longTerm?: () => Promise<string | undefined>;
}

/**
 * The policy before the model harness adjusts it. Every provider is taken to cache the prompt, and to keep it 5
 * minutes after the last call, unless a harness layer knows better.
 */
const MEMORY_DEFAULTS: MemoryPolicy = {
  // Half of observeAtShare: when the cache expires, at most this much history isn't observed yet and is sent whole.
  observeNewShare: 0.1,
  observeMidTurnAtShare: 0.6,
  waitAtShare: 0.9,
  observeAtShare: 0.2,
  reflectAtShare: 0.15,
  reflectToShare: 0.09,
  workingSetShare: 0.01,
  cacheTtlMs: 5 * 60_000,
  retryMs: 30_000,
};

type MemorySettings = MemoryPolicy & {model: MemoryModel};

/** Cap on tool output copied into events, so large reads don't flood clients. */
const MAX_EVENT_OUTPUT = 50_000;

/** Most calls from one model reply that run at the same time. */
const MAX_PARALLEL_CALLS = 8;

export interface SessionOptions {
  model: LanguageModel;
  /**
   * The model's id, e.g. "anthropic/claude-sonnet-4-5". Observations record it, so a thread continued on another model,
   * whose prompt cache holds nothing of it, resumes from them.
   */
  modelId?: string;
  /** Provider-specific request options, e.g. the reasoning effort. */
  providerOptions?: ProviderOptions;
  /** Shapes each call for `model`: prompt, tools, messages, request options. From `resolveModel`; the base harness by default. */
  modelHarness?: ModelHarness;
  sandbox: Sandbox;
  /**
   * The thread's background commands, kept by the host across the sessions it builds for the thread. Without it (or on
   * a sandbox that isn't `longRunning`), commands end with their call. Subagents never get it.
   */
  jobs?: Jobs;
  policy?: ApprovalPolicy;
  /** Maximum model calls per user turn. */
  maxSteps?: number;
  id?: string;
  /** Conversation to resume, as previously read from `history`. */
  history?: ModelMessage[];
  /** `seq` of the first event, so a resumed session continues its numbering. */
  firstSeq?: number;
  /** The built-in tools to offer; all of them by default. */
  tools?: Tools;
  /**
   * Tools beyond the built-in ones (subagents, skills, MCP, the host's), loaded when the first turn starts and again at
   * the start of the turn after `reloadTools` or a provider's `onChange`.
   */
  loadTools?: () => Promise<ToolProvider>;
  /** Who the agent is and how it works; the main agent's by default. */
  role?: AgentRole;
  /** Groups model calls that share a prompt prefix, for providers that route on it; the session id by default. */
  cacheKey?: string;
  /**
   * How the next turn runs, recorded on its `turn.started`. Asked once per turn; returns undefined when nothing changed
   * since the thread's last stamp, so unchanged turns aren't stamped again.
   */
  runtime?: () => TurnRuntime | undefined;
  /** Reads attached files. Without it, messages with attachments are refused. */
  readAttachment?: AttachmentReader;
  /** What the model accepts beyond text; other attachments reach it as text or as a note naming the file. */
  modelInputs?: ModelInputs;
  /**
   * Stores an image a tool returned with the thread's attachments, for `readAttachment` to read back by the id it
   * returns, possibly downscaled and so with another type. Without it, the model is told the image was left out.
   */
  saveImage?: (image: ToolImage) => Promise<{id: string; mediaType: string}>;
  /** The model's context window in tokens, so the agent can be told when the conversation nears it. */
  contextWindow?: number;
  /**
   * Tell the agent which files changed between its turns, and during a turn between its steps, which the user or
   * another program did. On by default for sessions with extra tools (the main agent's), off for subagents.
   * `intervalMs` is the least time between checks during a turn.
   */
  watchWorkspace?: boolean | {intervalMs: number};
  /**
   * Observational memory: condense long threads while their prompt cache is warm, and resume from that after the cache
   * expires. On by default for sessions with extra tools (the main agent's), off for subagents.
   */
  memory?: boolean | MemoryOptions;
  /** What the memory did and what it cost, e.g. for logging. */
  onMemory?: (event: MemoryEvent) => void;
  /** Wraps model calls, tool runs and approval decisions, first one outermost. Subagents get the same. */
  middleware?: Middleware[];
  /** Saved allow and deny rules, checked after the policy and middleware. Subagents get the same. */
  permissions?: Permissions;
  onEvent: (event: CoreEvent) => void;
  /**
   * Called each time the conversation moves on: the user's message, each model reply, each tool result. A host that
   * saves it before returning loses at most the step in progress if the app dies.
   */
  onCheckpoint?: (checkpoint: Checkpoint) => void;
  /**
   * Asks about gated calls on this session's behalf instead of emitting its own approval events. A subagent's events
   * don't reach the client, so its questions go to the parent, whose card the user can see and answer.
   */
  /** For a subagent, the policy of the thread that started it; see PolicyContext.parentPolicy. */
  parentPolicy?: ApprovalPolicy;
  askApproval?: (
    gate: Gate,
    callId: string,
    signal?: AbortSignal,
  ) => Promise<ApprovalOutcome>;
}

type ApprovalOutcome =
  | {approved: false; note?: string}
  | {approved: true; action: PendingAction};

/** How far each policy lets the agent go, so a child run never gets more than its parent. */
const POLICY_RANK: Record<ApprovalPolicy, number> = {
  'read-only': 0,
  ask: 1,
  auto: 2,
  yolo: 3,
};

function narrowerPolicy(a: ApprovalPolicy, b: ApprovalPolicy): ApprovalPolicy {
  return POLICY_RANK[a] <= POLICY_RANK[b] ? a : b;
}

interface ApprovalDecision {
  approved: boolean;
  note?: string;
  revised?: PendingAction;
  remember?: PermissionRule[];
}

interface PendingCall {
  toolCallId: string;
  /** Rokura's name for the tool. */
  toolName: string;
  /** The name the model called it by, when the model harness renamed it. */
  modelToolName?: string;
  input: unknown;
  error?: string;
}

export class Session {
  readonly id: string;
  private readonly opts: SessionOptions & {
    policy: ApprovalPolicy;
    maxSteps: number;
  };
  private readonly messages: ModelMessage[] = [];
  private readonly approvals = new Map<string, (d: ApprovalDecision) => void>();
  private tools: Tools;
  private extra: ToolProvider = NO_PROVIDER;
  /** Stops the current provider's change notifications. */
  private unwatch: (() => void) | undefined;
  private systemPrompt: string | undefined;
  private promptSizes: PromptSizes | undefined;
  private toolsStale = false;
  private abort: AbortController | undefined;
  /** Messages the user steered the running turn with, waiting for the agent's next step. */
  private readonly steers: {text: string; attachments: Attachment[]}[] = [];
  /** The first steered message is being read into the conversation, so it can no longer be withdrawn. */
  private takingSteer = false;
  private seq: number;
  /** How much of `messages` the last checkpoint covered. */
  private checkpointed: number;
  /** The last model call's context size, in tokens. */
  private contextTokens = 0;
  /** How many messages `contextTokens` covers; what came after is estimated. */
  private measuredAt = 0;
  /** Characters of the tool definitions the model is sent. */
  private toolChars = 0;
  /** What changed in the workspace between turns, when it's watched. */
  private readonly watch: ReturnType<typeof workspaceWatch> | undefined;
  /** The session's own sources of notes the agent is given as things happen; see context/notes.ts. */
  private readonly noteSources: readonly NoteSource[];
  /** When the last model call ended, which is when the provider's cache was last refreshed. */
  private lastCallAt: number | undefined;
  /** The observation being written, if any. */
  private observing: Promise<void> | undefined;
  /**
   * Observations that failed in a row. Past `MAX_FORCED_FAILURES`, a turn that's too full stops waiting on new ones and
   * goes on without, so a broken memory model can't hold every step up for the Observer's whole timeout.
   */
  private observeFailures = 0;
  /** Counts the times turns were taken back, so an observation written meanwhile knows its messages may be gone. */
  private takenBack = 0;
  /** The retry of a failed observation, scheduled; see `observe`. */
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly historyTool = historyTool(() => this.messages);
  /** Rokura's tool names by the names the model sees, for tools the model harness renamed. */
  private modelNames: Record<string, string> = {};

  constructor({id, history, firstSeq, ...opts}: SessionOptions) {
    this.id = id ?? randomUUID();
    this.opts = {policy: 'ask', maxSteps: 200, ...opts};
    this.tools = opts.tools ?? builtinTools;
    this.seq = firstSeq ?? 0;
    if (history) this.messages.push(...history);
    this.checkpointed = this.messages.length;
    const watching = this.opts.watchWorkspace ?? Boolean(this.opts.loadTools);
    this.watch = watching
      ? workspaceWatch(
          this.opts.sandbox,
          typeof watching === 'object' ? watching : {},
        )
      : undefined;

    const sources: NoteSource[] = [
      ...(this.watch ? [this.watch.source] : []),
      contextWindowNotes(() => ({
        tokens: this.contextTokens,
        window: this.opts.contextWindow,
      })),
      stepBudgetNotes(this.opts.maxSteps),
      ...(this.jobs ? [jobNotes(this.jobs)] : []),
    ];

    // Job events outside a turn (output, an ending) go out as this session's, continuing its numbering.
    if (this.jobs) this.jobs.onEvent = event => this.emit(event);

    this.noteSources = sources;
    // Resuming a turn that never finished: its calls without results were cut off mid-run.
    this.closeCalls(() => 'interrupted');
  }

  get running(): boolean {
    return this.abort !== undefined;
  }

  /**
   * What the agent may do without asking, from its next action: the user picked another policy, maybe mid-turn.
   * Subagents already running keep the policy they started with.
   */
  setPolicy(policy: ApprovalPolicy): void {
    this.opts.policy = policy;
  }

  /** The thread's background commands, where this session's sandbox can run them. */
  private get jobs(): Jobs | undefined {
    return this.opts.sandbox.longRunning ? this.opts.jobs : undefined;
  }

  /**
   * Settles once the Observer (and Reflector) writing in the background are done; undefined when they aren't running. An
   * observation lands in this session's history after its turn ended; whoever replaces the session waits for this so
   * it isn't lost.
   */
  get memorySettled(): Promise<void> | undefined {
    return this.observing;
  }

  /** The conversation so far, in a form that can be passed back as `history`. */
  get history(): readonly ModelMessage[] {
    return this.messages;
  }

  /** Entry point for all client messages, regardless of transport. */
  async handle(raw: unknown): Promise<void> {
    const msg = ClientMsg.parse(raw);

    switch (msg.type) {
      case 'session.message':
        await this.runTurn(msg.text, msg.attachments ?? [], msg.intent);

        return;
      case 'approval.respond':
        this.approvals.get(msg.requestId)?.({
          approved: msg.decision === 'approve',
          note: msg.note,
          revised: msg.revised,
          ...(msg.remember ? {remember: msg.remember} : {}),
        });

        this.approvals.delete(msg.requestId);

        return;
      case 'session.cancel':
        this.cancel();

        return;
      case 'job.stop':
        this.opts.jobs?.stop(msg.jobId, 'user');

        return;
    }
  }

  /** Runs one turn and resolves with how it ended. Aborting `signal` cancels it. */
  async run(text: string, signal?: AbortSignal): Promise<TurnResult> {
    if (signal?.aborted) throw new Error('Cancelled before it started');
    const onAbort = () => this.cancel();
    signal?.addEventListener('abort', onAbort, {once: true});

    try {
      return await this.runTurn(text, []);
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /**
   * Loads the extra tools and their prompt sections again when the next turn starts, e.g. after MCP servers changed.
   * Never mid-turn: a turn keeps one system prompt and tool list throughout, which keeps the prompt cache warm.
   */
  reloadTools(): void {
    this.toolsStale = true;
  }

  /** Resolves once the observation being written, if any, is done; for hosts and tests that need it settled. */
  async settled(): Promise<void> {
    await this.observing;
  }

  /** Stops listening to tool providers. The session can still run; it just won't hear about changes. */
  dispose(): void {
    this.unwatch?.();
    this.unwatch = undefined;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  /** A child run on this session's engine, e.g. a subagent: same ports, no more permissive than this session. */
  private spawn(opts: ChildOptions): ChildRun {
    const deferred = opts.deferred && [...opts.deferred];

    return new Session({
      id: opts.id,
      model: opts.model ?? this.opts.model,
      providerOptions: opts.providerOptions ?? this.opts.providerOptions,
      // A child on another model mustn't inherit this model's quirks.
      modelHarness:
        opts.modelHarness ?? (opts.model ? undefined : this.opts.modelHarness),
      sandbox: opts.sandbox ?? this.opts.sandbox,
      policy: narrowerPolicy(opts.policy ?? 'read-only', this.opts.policy),
      maxSteps: opts.maxSteps,
      tools: opts.tools,
      // A catalog of its own, without what else comes with extra tools: it's still a child, not a main agent.
      ...(deferred && {
        loadTools: async () => ({tools: {}, deferred}),
        watchWorkspace: false,
        memory: false,
      }),
      role: opts.role,
      cacheKey: opts.cacheKey,
      // Images its tools return are stored with this thread's; on another model, what it takes isn't known here.
      ...(!opts.model && {
        readAttachment: this.opts.readAttachment,
        saveImage: this.opts.saveImage,
        modelInputs: this.opts.modelInputs,
      }),
      middleware: this.opts.middleware,
      permissions: this.opts.permissions,
      history: opts.history,
      firstSeq: opts.firstSeq,
      onEvent: opts.onEvent,
      onCheckpoint: opts.onCheckpoint,
      // The top thread's policy, so nested subagents ask exactly when the thread the user sees would.
      parentPolicy: this.opts.parentPolicy ?? this.opts.policy,
      askApproval: (gate, callId, signal) =>
        this.requestApproval(gate, callId, signal),
    });
  }

  /**
   * Adds a message to the running turn without stopping it: the model gets it before its next call, once the current
   * calls are done. Returns false when no turn is running. Messages the turn ends before taking are dropped; the
   * `turn.steered` event says which ones it took.
   */
  steer(text: string, attachments: Attachment[] = []): boolean {
    if (!this.running) return false;
    if (attachments.length && !this.opts.readAttachment)
      throw new Error("This session can't receive attachments");
    this.steers.push({text, attachments});
    // An agent waiting on a command gets the message now rather than when the wait ends.
    this.jobs?.wake();

    return true;
  }

  /**
   * Withdraws a steered message the turn hasn't taken yet, by its place among those waiting. False when it's already
   * been taken or is being taken.
   */
  unsteer(index: number): boolean {
    if (index < 0 || index >= this.steers.length) return false;
    if (index === 0 && this.takingSteer) return false;
    this.steers.splice(index, 1);

    return true;
  }

  cancel(): void {
    this.abort?.abort();
    for (const resolve of this.approvals.values())
      resolve({approved: false, note: 'Cancelled by user'});
    this.approvals.clear();
  }

  private emit(event: CoreEventInput): void {
    this.opts.onEvent({
      ...event,
      sessionId: this.id,
      seq: this.seq++,
    } as CoreEvent);
  }

  private checkpoint(pending: readonly ToolResultPart[] = []): void {
    if (!this.opts.onCheckpoint) return;
    const at = this.checkpointed;
    this.checkpointed = this.messages.length;
    this.opts.onCheckpoint({
      at,
      messages: this.messages.slice(at),
      pending: [...pending],
    });
  }

  /** Answers the last reply's calls that have no result, so the history stays valid; the next checkpoint covers it. */
  private closeCalls(why: Parameters<typeof closeUnansweredCalls>[1]): void {
    const changed = closeUnansweredCalls(this.messages, why);
    if (changed !== -1)
      this.checkpointed = Math.min(this.checkpointed, changed);
  }

  /**
   * Takes the thinking out of the history from `from` on, once what it was signed against is no longer what the model
   * is sent; the next checkpoint covers it. Returns whether there was any.
   */
  private dropThinking(from: number): boolean {
    const changed = dropSignedThinking(this.messages, from);
    if (changed === -1) return false;
    this.checkpointed = Math.min(this.checkpointed, changed);

    return true;
  }

  private async runTurn(
    text: string,
    attachments: Attachment[],
    intent?: MessageIntent,
  ): Promise<TurnResult> {
    if (this.running)
      throw new Error('A turn is already running in this session');
    const read = this.opts.readAttachment;
    if (attachments.length && !read)
      throw new Error("This session can't receive attachments");
    const abort = new AbortController();
    this.abort = abort;
    const usage: Usage = {inputTokens: 0, outputTokens: 0};
    const startedAt = Date.now();
    const turnStart = this.messages.length;
    /** Results of the current step's calls, before they join the history as one tool message. */
    const pending: ToolResultPart[] = [];

    const finish = async (
      status: TurnStatus,
      error?: string,
      withdrawn?: boolean,
      errorSource?: 'sandbox',
    ): Promise<TurnResult> => {
      // Before the turn reports finishing, which can start the next one right away.
      await this.watch?.snapshot();
      const result: TurnResult = {
        status,
        text: lastAssistantText(this.messages.slice(turnStart)),
        usage,
        durationMs: Date.now() - startedAt,
        ...(error ? {error} : {}),
      };

      this.emit({
        type: 'turn.finished',
        status,
        ...(error ? {error} : {}),
        ...(errorSource ? {errorSource} : {}),
        usage,
        durationMs: result.durationMs,
        ...(withdrawn ? {withdrawn} : {}),
      });

      // A full window needs observations to continue from, however small the last measured call was.
      if (status === 'completed' || status === 'context-full')
        this.observe(status === 'context-full');

      return result;
    };

    const runtime = this.opts.runtime?.();
    this.emit({
      type: 'turn.started',
      at: startedAt,
      text,
      ...(attachments.length ? {attachments} : {}),
      ...(intent ? {intent} : {}),
      ...(runtime ? {runtime} : {}),
    });

    /** The seq after `turn.started`; still the next one while the agent hasn't said or done anything. */
    let quietSeq = this.seq;

    try {
      const inputs = this.opts.modelInputs ?? {image: true, pdf: false};
      const content = read
        ? await userContent(text, attachments, read, inputs)
        : text;

      // Dated, so observations can say when things happened.
      // A message the app wrote (commit, continue) is marked, so memory never reads its wording as the user's.
      this.messages.push(
        withTime({role: ROLE.user, content}, startedAt, intent?.kind),
      );

      this.checkpoint();

      if (!this.systemPrompt || this.toolsStale) {
        this.toolsStale = false;
        this.unwatch?.();
        this.extra = await (this.opts.loadTools?.() ?? NO_PROVIDER);
        this.unwatch = this.extra.onChange?.(() => this.reloadTools());
        this.tools = assembleTools(
          this.extra,
          this.opts.tools ?? builtinTools,
          Boolean(this.opts.loadTools),
        );

        // Always offered when memory is on, so the tool list doesn't change (and break the cache) on a resume.
        if (this.memory)
          this.tools = {...this.tools, read_history: this.historyTool};
        this.systemPrompt = buildSystemPrompt(
          this.extra.sections,
          this.opts.role,
          {
            catalog: Boolean(this.opts.loadTools),
          },
        );
      }

      const toolParts = toolSizes(specsOf(this.tools));
      this.toolChars =
        (toolParts.tools ?? 0) + (toolParts.skills ?? 0) + (toolParts.mcp ?? 0);

      // Over the window, continuing from observations is the one way to fit, whether or not the cache expired: they're
      // brought up to date first, so they cover everything before this message.
      const over = this.overLimit() > 0;
      if (over) await this.condense(turnStart);
      const resumed = await this.resume(
        turnStart,
        over ? 'over' : this.crowded() ? 'crowded' : undefined,
      );

      // Only the user's own words say what the turn is about: a message the app wrote for them (continue, retry,
      // commit) is the same every time, and would bring up whatever shares its wording.
      const beforeContext = this.seq;
      const context = await this.addContext(
        turnStart,
        resumed,
        intent ? undefined : text,
      );

      // Saying what memory brought up is not the agent saying or doing anything: the turn can still be taken back.
      quietSeq += this.seq - beforeContext;
      const prompt = promptSizes(this.systemPrompt, context);
      this.promptSizes = {
        ...prompt,
        ...toolParts,
        // The skills list and the tool catalog count with the tool definitions they describe.
        skills: prompt.skills + (toolParts.skills ?? 0),
        mcp: prompt.mcp + (toolParts.mcp ?? 0),
      };

      for (let step = 0; step < this.opts.maxSteps; step++) {
        if (step > 0) await this.keepFitting(turnStart);
        const over = this.overLimit();
        if (over > 0)
          return finish('context-full', this.contextFullMessage(over));
        let calls: PendingCall[] = [];
        let answered = false;
        await chain(
          this.opts.middleware ?? [],
          m => m.model,
          {sessionId: this.id, step, usage: {...usage}, signal: abort.signal},
          async () => {
            ({calls, answered} = await this.modelStep(
              abort.signal,
              usage,
              step,
            ));
          },
        );

        this.checkpoint();
        // The SDK answered the model's invalid calls itself (e.g. malformed JSON): let the model see the errors and retry.
        if (calls.length === 0 && answered) continue;

        if (calls.length === 0) {
          // The user steered while the agent was giving its final reply: it answers that before finishing.
          if (await this.takeSteers()) continue;

          return finish('completed');
        }

        await this.watch?.beforeTools();
        await this.runTools(calls, abort.signal, usage, pending);
        await this.watch?.afterTools();
        const order = new Map(calls.map((c, i) => [c.toolCallId, i]));
        pending.sort(
          (a, b) =>
            (order.get(a.toolCallId) ?? 0) - (order.get(b.toolCallId) ?? 0),
        );

        // Things the agent should know before its next call ride on this step's results, which keeps the history's
        // shape (a user message here would read as a new turn).
        const {notes, told, recalled} = await this.collectNotes('step', step, {
          calls: calls.map(c => ({tool: c.toolName, input: c.input})),
        });

        if (recalled.length)
          this.emit({
            type: 'memory.recalled',
            moment: 'step',
            entries: recalled,
          });

        appendToResults(pending, notes);
        const results: ModelMessage = {
          role: ROLE.tool,
          content: pending.splice(0),
        };

        this.messages.push(notes.length ? withTold(results, told) : results);
        this.checkpoint();
        await this.takeSteers();
      }

      return finish('step-limit');
    } catch (err) {
      // Stopped before the agent said or did anything: take the turn back, so the user can edit and resend the message.
      // Messages the app wrote (e.g. continuing an interrupted turn) aren't the user's to edit, so those stay.
      if (abort.signal.aborted && !intent && this.seq === quietSeq) {
        this.messages.length = turnStart;
        this.takenBack++;
        this.checkpointed = Math.min(this.checkpointed, turnStart);
        this.checkpoint();

        return finish('cancelled', undefined, true);
      }

      // Keep the results already in, and tell the model what happened to the rest.
      if (pending.length)
        this.messages.push({role: ROLE.tool, content: pending.splice(0)});
      this.closeCalls(() =>
        abort.signal.aborted ? 'cancelled' : 'interrupted',
      );

      this.checkpoint();

      return abort.signal.aborted
        ? finish('cancelled')
        : finish('failed', turnErrorMessage(err), false, errorSource(err));
    } finally {
      this.abort = undefined;
      this.steers.length = 0;
    }
  }

  /**
   * Starts the user message at `index` with what the model should know about where it works: the whole context when
   * the conversation hasn't had it yet, else a reminder of what changed since it was last given, if anything did.
   * The message keeps what it told the model, so a session resumed later knows what's already been said. Returns the
   * context as it stands.
   */
  private async addContext(
    index: number,
    fresh = false,
    text?: string,
  ): Promise<ContextSection[]> {
    // After a resume, the model no longer sees where it was first told, so it's told everything again.
    const before = fresh
      ? undefined
      : announcedContext(this.messages.slice(0, index));

    // Asked either way, so sources can mark where the turn starts. The whole context says all there is to say, except
    // for sources that speak to the message itself (what memory holds about it).
    const {notes, told, recalled} = await this.collectNotes(
      'turn',
      undefined,
      text === undefined ? {} : {text},
      !before,
    );

    const sections = await buildContext(
      {
        sandbox: this.opts.sandbox,
        policy: this.opts.policy,
        sections: this.extra.sections,
        namespaces: this.opts.loadTools
          ? (this.extra.deferred ?? [])
          : undefined,
        jobs: this.jobs?.running(),
      },
      {snapshots: !before},
    );

    const block = before
      ? renderReminder(before, sections, notes)
      : [
          renderContext(sections),
          ...(notes.length ? [renderNotes(notes)] : []),
        ].join('\n');

    const message = this.messages[index];
    if (!block || message?.role !== ROLE.user) return sections;
    const content =
      typeof message.content === 'string'
        ? [{type: PART.text, text: message.content}]
        : message.content;

    const marked = withContextState(
      {...message, content: [{type: PART.text, text: block}, ...content]},
      stateOf(sections),
      !before,
    );

    this.messages[index] =
      told && notes.length ? withTold(marked, told) : marked;

    if (recalled.length)
      this.emit({type: 'memory.recalled', moment: 'turn', entries: recalled});

    this.checkpointed = Math.min(this.checkpointed, index);
    this.checkpoint();

    return sections;
  }

  /** The notes due at `moment`, against what the history says was already told. */
  private collectNotes(
    moment: NoteMoment,
    step?: number,
    subject?: NoteSubject,
    whole = false,
  ) {
    // The providers' sources come and go with their tools, so the ledger is put together when it's asked.
    return new NoteLedger([
      ...this.noteSources,
      ...(this.extra.notes ?? []),
    ]).collect(moment, toldIn(this.messages), step, subject, whole);
  }

  /**
   * By how many tokens the next request would go over the context window, estimated: the last call's measured size
   * plus what was added since, or when nothing's measured (a new session, or after a resume) the whole request.
   * Zero or less when it fits or there's no window.
   */
  private overLimit(): number {
    const window = this.opts.contextWindow;
    if (!window) return 0;

    return this.nextRequestTokens() - window;
  }

  /** The next request's size in tokens, estimated as `overLimit` describes. */
  private nextRequestTokens(): number {
    return this.contextTokens > 0
      ? this.contextTokens +
          tokens(textLength(this.messages.slice(this.measuredAt)))
      : tokens(
          (this.systemPrompt?.length ?? 0) +
            this.toolChars +
            textLength(modelView(this.messages)),
        );
  }

  /** The next request's share of the context window; 0 without a window. */
  private windowShare(): number {
    const window = this.opts.contextWindow;

    return window ? this.nextRequestTokens() / window : 0;
  }

  private contextFullMessage(over: number): string {
    const window = this.opts.contextWindow ?? 0;

    return `The conversation no longer fits this thread's context window: the next request needs about ${window + over} tokens, and the window is ${window}.`;
  }

  /** Adds the messages the user steered with to the conversation, between two steps. False when there were none. */
  private async takeSteers(): Promise<boolean> {
    if (this.steers.length === 0) return false;
    const read = this.opts.readAttachment;
    const inputs = this.opts.modelInputs ?? {image: true, pdf: false};

    while (this.steers.length) {
      const {text, attachments} = this.steers[0]!;
      this.takingSteer = true;
      let content: Awaited<ReturnType<typeof userContent>> | string;

      try {
        content = read
          ? await userContent(text, attachments, read, inputs)
          : text;
      } finally {
        this.takingSteer = false;
      }

      this.steers.shift();
      this.emit({
        type: 'turn.steered',
        at: Date.now(),
        text,
        ...(attachments.length ? {attachments} : {}),
      });

      this.messages.push(
        withTime(
          {role: ROLE.user, content, providerOptions: STEERED},
          Date.now(),
        ),
      );
    }

    this.checkpoint();

    return true;
  }

  private get harness(): ModelHarness {
    return this.opts.modelHarness ?? baseModelHarness;
  }

  /** The memory settings, or undefined when it's off. */
  private get memory(): MemorySettings | undefined {
    const opt = this.opts.memory ?? Boolean(this.opts.loadTools);
    if (opt === false) return undefined;
    const own = {
      model: this.opts.model,
      providerOptions: this.opts.providerOptions,
      ...(this.opts.contextWindow && {contextWindow: this.opts.contextWindow}),
    };

    const policy = this.harness.memory(
      {...MEMORY_DEFAULTS},
      {contextWindow: this.opts.contextWindow},
    );

    return {...policy, model: own, ...(opt === true ? {} : opt)};
  }

  /** The conversation before `upTo` as it's sent now, in tokens, roughly. */
  private sentTokens(upTo: number): number {
    return tokens(
      (this.systemPrompt?.length ?? 0) +
        this.toolChars +
        textLength(modelView(this.messages.slice(0, upTo))),
    );
  }

  /**
   * Whether a conversation this big takes `observeAtShare` of the window: below that, a small one costs little to cache
   * again, and observations would lose detail for nothing. Always, with no window known.
   */
  private worthResuming(sent: number, memory: MemorySettings): boolean {
    const window = this.opts.contextWindow;

    return !window || sent >= window * memory.observeAtShare;
  }

  /**
   * The window the memory's sizes are shares of: the thread model's, or the memory model's when that's smaller, as the
   * Observer and Reflector must be able to read what they're given. Undefined when neither is known.
   */
  private memoryWindow(memory: MemorySettings): number | undefined {
    const windows = [
      this.opts.contextWindow,
      memory.model.contextWindow,
    ].filter((w): w is number => Boolean(w));

    return windows.length ? Math.min(...windows) : undefined;
  }

  /**
   * The request for a model call: the system prompt (in a message, so the harness can give it its own cache point), the
   * conversation as the model sees it, and the tools.
   */
  private async request(step: number) {
    const harness = this.harness;
    const call: CallInfo = {
      sessionId: this.id,
      cacheKey: this.opts.cacheKey ?? this.id,
      step,
      ...(this.opts.contextWindow
        ? {contextWindow: this.opts.contextWindow}
        : {}),
      ...(this.lastCallAt !== undefined
        ? {idleMs: Date.now() - this.lastCallAt}
        : {}),
    };

    const view = modelView(this.messages);
    const messages = this.opts.readAttachment
      ? await resolveAttachments(
          [...view],
          this.opts.readAttachment,
          this.opts.modelInputs,
        )
      : [...view];

    const {tools, names} = harness.tools(
      modelToolSet(specsOf(this.tools)),
      call,
    );

    this.modelNames = names;
    const system = harness.systemMessage(
      {
        role: ROLE.system,
        content: harness.system(this.systemPrompt ?? '', call),
      },
      call,
    );

    return {
      names,
      params: {
        model: this.opts.model,
        providerOptions: harness.request({...this.opts.providerOptions}, call),
        system,
        // A string cut mid-character anywhere in the history would fail every request from then on.
        messages: wellFormedDeep(harness.messages(messages, call)),
        tools,
      },
    };
  }

  /**
   * Whether the conversation, as the next request sends it, takes `observeMidTurnAtShare` of the window: a turn started
   * like that would be told to observe at its first step, so it starts from observations already written instead.
   */
  private crowded(): boolean {
    const memory = this.memory;

    return (
      Boolean(memory && this.opts.contextWindow) &&
      this.windowShare() >= memory!.observeMidTurnAtShare
    );
  }

  /**
   * Starts the turn at `turnStart` from the newest observation instead of the whole history, when the cache has expired
   * since the last model call, so sending the history again would mean caching all of it again. The last call is this
   * session's, or after a restart the one the observation recorded. Returns whether it did.
   *
   * `full` starts from observations even with the cache fresh: `over` when the conversation no longer fits the window
   * (observations were brought up to date for it), `crowded` when it takes most of it; see `crowded`. Caching the
   * shorter conversation once costs less than sending the long one with every step of the turn.
   */
  private async resume(
    turnStart: number,
    full?: 'over' | 'crowded',
  ): Promise<boolean> {
    const memory = this.memory;
    if (!memory) return false;
    const overLimit = full === 'over';
    let found = latestObservation(this.messages.slice(0, turnStart));
    if (!found) return false;

    // Crowded but already continuing from this observation: starting from it again frees nothing.
    if (
      full === 'crowded' &&
      (latestResume(this.messages)?.from ?? 0) >=
        (resumeFrom(this.messages, found.observation.covers) ?? 0)
    )
      full = undefined;
    const idleMs =
      Date.now() - Math.max(this.lastCallAt ?? 0, found.observation.at);

    // Written while the thread ran on another model, and no call on this one yet: nothing of it is cached here.
    const {cacheModel} = found.observation;
    const switched =
      this.lastCallAt === undefined &&
      Boolean(cacheModel) &&
      cacheModel !== this.opts.modelId;

    if (idleMs <= memory.cacheTtlMs && !full && !switched) return false;
    // The whole conversation as it's sent now; a small one costs little to cache again, and observations would lose
    // detail for nothing.
    const tokensBefore = this.sentTokens(turnStart);
    if (!overLimit && !this.worthResuming(tokensBefore, memory)) return false;

    // An observation still being written covers more; resuming from the one before would leave it unused. Merely
    // crowded, the turn doesn't hold up for it: the next turn starts from it.
    if (this.observing && full !== 'crowded') {
      await this.observing;
      found = latestObservation(this.messages.slice(0, turnStart)) ?? found;
    }

    const from = resumeFrom(this.messages, found.observation.covers);
    if (from === undefined) return false;
    const changed = await changedFiles(
      this.opts.sandbox,
      found.observation.files,
    ).catch(() => []);

    // The steps since the observation are sent again, now after the observations instead of the history they followed.
    this.dropThinking(from);
    this.messages[turnStart] = withResume(this.messages[turnStart]!, {
      from,
      observation: found.index,
      changed,
    });

    this.checkpointed = Math.min(this.checkpointed, turnStart);
    this.checkpoint();
    this.opts.onMemory?.({
      type: MEMORY_EVENT.resumed,
      from,
      observation: found.index,
      idleMs,
      changed,
    });

    this.emit({
      type: 'memory.updated',
      phase: 'resumed',
      ...(full && {reason: 'limit' as const}),
      tokensBefore: this.contextTokens > 0 ? this.contextTokens : tokensBefore,
      tokensAfter: found.observation.tokens,
    });

    // The request is smaller now; until the next call measures it, it's estimated whole.
    this.contextTokens = 0;

    return true;
  }

  /**
   * After a turn on a long thread, has the Observer add what happened since the last observation to the log, and the
   * Reflector condense it if it grew too big. In the background; the next turn can start meanwhile.
   */
  private observe(
    force = false,
    covers = this.messages.length,
    retry = false,
  ): void {
    const memory = this.memory;
    if (!memory || this.observing) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    // Observations are of use once a resume may start from them, so not before the thread is big enough for one; that
    // takes knowing the window.
    if (
      !force &&
      (!this.opts.contextWindow ||
        !this.worthResuming(this.sentTokens(covers), memory))
    )
      return;
    const previous = latestObservation(this.messages)?.observation;
    if (previous?.covers === covers) return;
    // After the first observation, wait until enough has happened since to be worth writing up, as a share of the
    // smaller window: the Observer must be able to read it.
    const window = this.memoryWindow(memory);

    // A retry catches up on what the failed one couldn't, whatever its size.
    if (!force && !retry && previous && window) {
      const fresh = tokens(
        textLength(this.messages.slice(previous.covers, covers)),
      );

      if (fresh < window * memory.observeNewShare) return;
    }

    const startedAt = Date.now();
    const pending = covers - (previous?.covers ?? 0);
    this.emit({
      type: 'memory.updated',
      phase: 'observing',
      messages: pending,
      ...(force && {forced: true}),
    });

    const failed = (error: string, takenBack = false) => {
      if (!takenBack) this.observeFailures++;
      const durationMs = Date.now() - startedAt;
      this.emit({
        type: 'memory.updated',
        phase: 'failed',
        error,
        durationMs,
        messages: pending,
        failures: this.observeFailures,
      });

      this.opts.onMemory?.({
        type: MEMORY_EVENT.failed,
        error,
        durationMs,
        messages: pending,
        failures: this.observeFailures,
      });

      if (!takenBack) this.scheduleRetry();
    };

    // After a turn, a backlog too big for a few Observer calls is caught up over the next turns; when the turn needs
    // the room, all of it at once. After a failure, one call at a time, so each try is short and its work kept.
    this.observing = this.writeObservation(
      memory,
      covers,
      this.observeFailures > 0 ? 1 : force ? undefined : MAX_OBSERVER_BATCHES,
      startedAt,
    )
      .then(written => {
        if (written) this.observeFailures = 0;
        else failed('The turn it covered was taken back meanwhile', true);
      })
      .catch(err => failed(errorMessage(err)))
      .finally(() => {
        this.observing = undefined;
      });
  }

  /**
   * Tries a failed observation again after a pause, between turns: the next turn's end would be too late when the
   * backlog it leaves is what makes the turn slow. A running turn tries again itself, in `keepFitting` and at its end.
   */
  private scheduleRetry(): void {
    const memory = this.memory;
    if (!memory || this.observeFailures > MAX_OBSERVER_RETRIES) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (!this.running) this.observe(false, this.messages.length, true);
    }, memory.retryMs);

    this.retryTimer.unref?.();
  }

  /**
   * Between the steps of a long turn, keeps it inside the context window: past `observeMidTurnAtShare` the Observer writes up
   * the turn so far in the background, past `waitAtShare` (or over the window) the turn waits for that, and once
   * observations of part of this turn are ready, it continues from them and the steps since.
   */
  private async keepFitting(turnStart: number): Promise<void> {
    const memory = this.memory;
    if (!memory || !this.opts.contextWindow) return;
    await this.continueMidTurn(turnStart);
    const tooFull = () =>
      this.windowShare() >= memory.waitAtShare || this.overLimit() > 0;

    if (tooFull() && this.observing) {
      await this.observing;
      await this.continueMidTurn(turnStart);
    }

    // The Observer keeps failing: going on without it beats waiting out its timeout at every step.
    if (this.observeFailures >= MAX_FORCED_FAILURES) return;

    if (tooFull()) {
      this.observe(true);
      await this.observing;
      await this.continueMidTurn(turnStart);
    } else if (this.windowShare() >= memory.observeMidTurnAtShare) {
      this.observe(true);
    }
  }

  /**
   * Continues the running turn from the newest observation, when it covers part of this turn that the model is still
   * sent in full: the model gets the observations, then the steps after them. Returns whether it did.
   */
  private async continueMidTurn(turnStart: number): Promise<boolean> {
    const found = latestObservation(this.messages);
    if (!found) return false;
    const {covers} = found.observation;
    const carrier = this.messages[covers - 1];
    if (
      covers <= turnStart ||
      carrier?.role !== ROLE.tool ||
      found.index !== covers - 1
    )
      return false;
    if ((latestResume(this.messages)?.from ?? 0) >= covers) return false;
    const tokensBefore = this.nextRequestTokens();
    const changed = await changedFiles(
      this.opts.sandbox,
      found.observation.files,
    ).catch(() => []);

    // The steps taken while the observation was written are sent again, now after it instead of the turn so far.
    this.dropThinking(covers);
    this.messages[covers - 1] = withResume(carrier, {
      from: covers,
      observation: found.index,
      changed,
    });

    this.checkpointed = Math.min(this.checkpointed, covers - 1);
    this.checkpoint();
    // The request is smaller now; until the next call measures it, it's estimated whole.
    this.contextTokens = 0;
    this.opts.onMemory?.({
      type: MEMORY_EVENT.resumed,
      from: covers,
      observation: found.index,
      idleMs: 0,
      changed,
    });

    this.emit({
      type: 'memory.updated',
      phase: 'resumed',
      reason: 'limit',
      midTurn: true,
      tokensBefore,
      tokensAfter: this.nextRequestTokens(),
    });

    return true;
  }

  /** Waits for observations of everything before `turnStart`, writing them if no observation covers it yet. */
  private async condense(turnStart: number): Promise<void> {
    await this.observing;
    if (
      latestObservation(this.messages.slice(0, turnStart))?.observation
        .covers === turnStart
    )
      return;
    this.observe(true, turnStart);
    await this.observing;
  }

  /** Writes the observation of the first `covers` messages; false when there was nothing left to write it on. */
  private async writeObservation(
    memory: MemorySettings,
    upTo: number,
    maxBatches?: number,
    startedAt = Date.now(),
  ): Promise<boolean> {
    if (!this.messages[upTo - 1]) return false;
    const takenBack = this.takenBack;
    const before = this.messages.slice(0, upTo);
    // The turn's last call, which the cache's age counts from; the Observer's own calls don't refresh it.
    const lastCallAt = this.lastCallAt ?? Date.now();
    const previous = latestObservation(before)?.observation;
    const start = previous?.covers ?? 0;
    const window = this.memoryWindow(memory);
    const longTerm =
      typeof this.opts.memory === 'object'
        ? await this.opts.memory.longTerm?.().catch(() => undefined)
        : undefined;

    const result = await observe({
      ...(longTerm && {longTerm}),
      memory: memory.model,
      previous,
      messages: before.slice(start),
      ...(window && {
        reflectAboveTokens: Math.floor(window * memory.reflectAtShare),
        reflectToTokens: Math.floor(window * memory.reflectToShare),
        workingSetTokens: Math.floor(window * memory.workingSetShare),
      }),
      ...(maxBatches !== undefined && {maxBatches}),
      // Batches the size of the smaller window, not the memory model's alone: one call over a huge backlog is slow and
      // the first to time out.
      ...(window && {batchTokens: Math.floor(window * OBSERVER_BATCH_SHARE)}),
      signal: AbortSignal.timeout(300_000),
    });

    const covers = start + result.count;
    const touched = touchedFiles(
      this.messages.slice(0, covers),
      name => this.toolByModelName(name)?.spec,
    );

    const files = await hashFiles(this.opts.sandbox, touched);
    // The turn it covers was taken back meanwhile. Compared by count, not identity: messages are replaced in place
    // (thinking dropped, resume marks) without being taken back.
    if (this.takenBack !== takenBack || this.messages.length < covers)
      return false;
    const current = this.messages[covers - 1]!;
    const {reflected, usage, durable, count: _, ...memoryState} = result;
    const model = memory.model.id;
    const cacheModel = this.opts.modelId;
    this.messages[covers - 1] = withObservation(current, {
      ...memoryState,
      covers,
      at: lastCallAt,
      files,
      reflected,
      usage,
      ...(model && {model}),
      ...(cacheModel && {cacheModel}),
    });

    this.checkpointed = Math.min(this.checkpointed, covers - 1);
    // A running turn's next checkpoint covers it, with that turn's pending results.
    if (!this.running) this.checkpoint();
    this.emit({
      type: 'memory.updated',
      phase: 'observed',
      reflected,
      tokensBefore: previous?.tokens ?? 0,
      tokensAfter: memoryState.tokens,
      step: usage,
      ...(model && {model}),
      durationMs: Date.now() - startedAt,
      messages: result.count,
    });

    this.opts.onMemory?.({
      type: MEMORY_EVENT.observed,
      durationMs: Date.now() - startedAt,
      covers,
      tokens: memoryState.tokens,
      reflected,
      usage,
      durable,
    });

    return true;
  }

  /** One model call. Streams text to the client and returns the tool calls the model made. */
  private async modelStep(
    signal: AbortSignal,
    usage: Usage,
    step: number,
    retried = false,
  ): Promise<{calls: PendingCall[]; answered: boolean}> {
    const {params, names} = await this.request(step);
    const result = streamText({...params, abortSignal: signal});

    const calls: PendingCall[] = [];
    let streamError: unknown;
    // What the model has written so far, kept if the user stops it mid-reply.
    let written = '';

    try {
      for await (const part of result.fullStream) {
        switch (part.type) {
          case 'text-delta':
            written += part.text;
            this.emit({type: 'assistant.delta', text: part.text});
            break;
          // The model started writing a call. Its input can take a while (a whole canvas, say), so the client learns of
          // the call now, without input, and gets it again with its input when it runs.
          case 'tool-input-start':
            this.emit({
              type: 'tool.started',
              callId: part.id,
              tool: names[part.toolName] ?? part.toolName,
            });

            break;
          case PART.toolCall:
            calls.push({
              toolCallId: part.toolCallId,
              toolName: names[part.toolName] ?? part.toolName,
              ...(names[part.toolName] ? {modelToolName: part.toolName} : {}),
              input: part.input,
              error: part.invalid ? errorMessage(part.error) : undefined,
            });

            break;

          case 'finish': {
            const input = part.totalUsage.inputTokens ?? 0;
            const output = part.totalUsage.outputTokens ?? 0;
            usage.inputTokens += input;
            usage.outputTokens += output;
            this.lastCallAt = Date.now();

            // Each call resends the whole conversation, so this call's input plus its reply is the context size.
            if (input > 0) {
              this.contextTokens = input + output;
              this.emit({
                type: 'context.updated',
                contextTokens: input + output,
                breakdown: contextBreakdown(
                  this.promptSizes ?? {system: 0, rules: 0},
                  this.messages,
                  input,
                  output,
                ),
                step: {
                  inputTokens: input,
                  outputTokens: output,
                  cacheReadTokens:
                    part.totalUsage.inputTokenDetails?.cacheReadTokens ?? 0,
                  cacheWriteTokens:
                    part.totalUsage.inputTokenDetails?.cacheWriteTokens ?? 0,
                },
              });
            }

            break;
          }

          case 'error':
            streamError ??= part.error;
            break;
        }
      }
    } catch (err) {
      if (!signal.aborted) streamError ??= err;
    }

    if (signal.aborted) {
      // The user saw this text, so the model should too: continuing the turn then picks up mid-sentence.
      if (written.trim())
        this.messages.push({role: ROLE.assistant, content: written});
      throw new Error('aborted');
    }

    if (streamError) {
      // The prompt changed under thinking the history still held (new tools, another model, an updated system prompt).
      // Refused before anything was written, so the call is made again without it, once.
      if (
        !retried &&
        !written &&
        calls.length === 0 &&
        staleThinking(streamError) &&
        this.dropThinking(0)
      )
        return this.modelStep(signal, usage, step, true);

      throw streamError;
    }

    const responseMessages = await result.responseMessages;
    this.messages.push(...responseMessages);
    if (this.contextTokens > 0) this.measuredAt = this.messages.length;

    // The SDK already answers some invalid calls itself; don't answer those twice.
    const answered = new Set(
      responseMessages.flatMap(m =>
        m.role === ROLE.tool
          ? m.content.flatMap(p =>
              p.type === PART.toolResult ? [p.toolCallId] : [],
            )
          : [],
      ),
    );

    return {
      calls: calls.filter(c => !answered.has(c.toolCallId)),
      answered: answered.size > 0,
    };
  }

  /**
   * Runs a model reply's calls, adding each result to `pending` (and checkpointing) as it comes in. Consecutive calls to
   * tools that allow it run at the same time; the rest run one by one, so approvals are asked one at a time.
   */
  private async runTools(
    calls: PendingCall[],
    signal: AbortSignal,
    usage: Usage,
    pending: ToolResultPart[],
  ): Promise<void> {
    const runOne = async (call: PendingCall) => {
      const result = await this.runTool(call, signal, usage);
      pending.push(result);
      this.checkpoint(pending);
    };

    let i = 0;

    while (i < calls.length) {
      let end = i;
      while (
        end < calls.length &&
        end - i < MAX_PARALLEL_CALLS &&
        this.concurrent(calls[end]!)
      )
        end++;

      if (end === i) {
        await runOne(calls[i]!);
        i++;
        continue;
      }

      const settled = await Promise.allSettled(calls.slice(i, end).map(runOne));
      const failed = settled.find(
        (s): s is PromiseRejectedResult => s.status === 'rejected',
      );

      if (failed) throw failed.reason;
      i = end;
    }
  }

  /** A tool by the name the model called it by, which the history keeps. */
  private toolByModelName(name: string): Tool | undefined {
    const own = this.modelNames[name] ?? name;

    return Object.hasOwn(this.tools, own) ? this.tools[own] : undefined;
  }

  private concurrent(call: PendingCall): boolean {
    const def = Object.hasOwn(this.tools, call.toolName)
      ? this.tools[call.toolName]
      : undefined;

    if (!def?.policy.concurrent || call.error) return false;
    // A call that will ask to reach outside the workspace runs alone, so its question is asked on its own.
    const parsed = def.spec.parse(call.input);

    return !parsed.ok || !this.outsidePaths(def, parsed.input).length;
  }

  /** The paths a call reaches outside the workspace and the folders it allowed so far, with the folder each needs. */
  private outsidePaths(
    def: Tool,
    input: unknown,
  ): {path: string; directory: string}[] {
    const sandbox = this.opts.sandbox;
    if (!sandbox.outsideFolder || !def.policy.paths) return [];

    return def.policy.paths(input).flatMap(path => {
      const directory = sandbox.outsideFolder!(path);

      return directory ? [{path, directory}] : [];
    });
  }

  /**
   * Asks to reach a folder outside the workspace when the call needs one, and lets the sandbox reach it once allowed.
   * Returns why the call can't run, or null when it can.
   */
  private async allowOutside(
    def: Tool,
    input: unknown,
    callId: string,
  ): Promise<{summary: string; reason: string} | null> {
    for (const {path, directory} of this.outsidePaths(def, input)) {
      // Saved tool outputs are read where they are, without asking.
      if (await isToolOutput(path)) continue;
      const action: PendingAction = {kind: 'external', path, directory};
      const ruled = this.opts.permissions
        ? checkRules(this.opts.permissions.rules(), action)
        : null;

      if (ruled === 'deny')
        return {
          summary: 'Blocked by a deny rule',
          reason: "The user's saved permission rules don't allow this action.",
        };

      if (
        (ruled ?? decideExternal(this.opts.policy, this.opts.parentPolicy)) ===
        'ask'
      ) {
        const decision = await this.requestApproval(
          {decision: 'ask', action},
          callId,
        );

        if (!decision.approved) {
          const note = decision.note ? ` User's note: ${decision.note}` : '';

          return {
            summary: 'Rejected by user',
            reason: `The user didn't allow access to ${directory}, outside the workspace.${note}`,
          };
        }
      }

      this.opts.sandbox.allowFolder?.(directory);
    }

    return null;
  }

  private async runTool(
    call: PendingCall,
    signal: AbortSignal,
    usage: Usage,
  ): Promise<ToolResultPart> {
    const {toolCallId, toolName} = call;
    const reply = (output: ToolResultPart['output']): ToolResultPart => ({
      type: PART.toolResult,
      toolCallId,
      // History keeps the model's name, so its calls and results match on the next request.
      toolName: call.modelToolName ?? toolName,
      output,
    });

    const finish = async (r: ToolResult): Promise<ToolResultPart> => {
      const output =
        r.output.length > MAX_EVENT_OUTPUT
          ? `${r.output.slice(0, MAX_EVENT_OUTPUT)}\n[truncated]`
          : r.output;

      this.emit({
        type: 'tool.finished',
        callId: toolCallId,
        ok: r.ok,
        summary: r.summary,
        output,
      });

      return reply(await this.toolOutput(r));
    };

    const def = Object.hasOwn(this.tools, toolName)
      ? this.tools[toolName]
      : undefined;

    const shown = call.error ? undefined : def?.policy.display?.(call.input);
    this.emit({
      type: 'tool.started',
      callId: toolCallId,
      tool: shown?.tool ?? toolName,
      input: shown ? shown.input : call.input,
    });

    if (!def) return finish(failure(`Unknown tool "${toolName}"`));
    if (call.error) return finish(failure(`Invalid arguments: ${call.error}`));

    const parsed = def.spec.parse(call.input);
    if (!parsed.ok)
      return finish(failure(`Invalid arguments: ${parsed.error}`));
    const {input} = parsed;

    // Approval and running get different contexts: deciding never touches the sandbox's write side, and running never
    // sees the policy.
    const policyCtx: PolicyContext = {
      policy: this.opts.policy,
      ...(this.opts.parentPolicy && {parentPolicy: this.opts.parentPolicy}),
      workspace: this.opts.sandbox,
      signal,
    };

    const runCtx: SpawnContext = {
      sandbox: this.opts.sandbox,
      signal,
      callId: toolCallId,
      ...(this.jobs && {jobs: this.jobs}),
      onOutput: chunk =>
        this.emit({type: 'tool.output', callId: toolCallId, chunk}),
      spawn: child => this.spawn(child),
      onAgent: event => {
        // A subagent's tokens are part of what this turn cost.
        if (event.type === 'agent.step') {
          usage.inputTokens += event.step.inputTokens;
          usage.outputTokens += event.step.outputTokens;
        }

        this.emit({...event, callId: toolCallId});
      },
    };

    const middleware = this.opts.middleware ?? [];
    const info: ToolCallInfo = {
      sessionId: this.id,
      callId: toolCallId,
      toolName,
      input,
      signal,
    };

    try {
      const refused = await this.allowOutside(def, input, toolCallId);

      if (refused) {
        this.emit({
          type: 'tool.finished',
          callId: toolCallId,
          ok: false,
          summary: refused.summary,
        });

        return reply({type: OUTPUT.executionDenied, reason: refused.reason});
      }

      const own = def.policy.approval
        ? await def.policy.approval(input, policyCtx)
        : null;

      const gated = middleware.length
        ? await applyGates(middleware, info, own)
        : own;

      // Saved rules come last: a deny rule refuses what the policy allows, an allow rule skips a question it would ask.
      const ruled =
        gated && this.opts.permissions
          ? checkRules(this.opts.permissions.rules(), gated.action)
          : null;

      const gate: Gate | null =
        gated && ruled === 'deny'
          ? {...gated, decision: 'deny'}
          : gated && ruled === 'allow' && gated.decision === 'ask'
            ? {...gated, decision: 'allow'}
            : gated;

      if (gate?.decision === 'deny') {
        const byRule = ruled === 'deny';
        this.emit({
          type: 'tool.finished',
          callId: toolCallId,
          ok: false,
          summary: byRule
            ? 'Blocked by a deny rule'
            : 'Blocked by read-only policy',
        });

        return reply({
          type: OUTPUT.executionDenied,
          reason: byRule
            ? "The user's saved permission rules don't allow this action."
            : `The "${this.opts.policy}" approval policy does not allow this action.`,
        });
      }

      // Tools that run only what the user approved (Rokura settings changes) take a rule's or the user's standing
      // approval (e.g. memory's auto-approve setting) as the user's.
      if (gate && (gate !== gated || gate.decision === 'allow'))
        runCtx.approved = gate.action;

      if (gate?.decision === 'ask') {
        const decision = await this.requestApproval(gate, toolCallId);

        if (!decision.approved) {
          this.emit({
            type: 'tool.finished',
            callId: toolCallId,
            ok: false,
            summary: 'Rejected by user',
          });

          const note = decision.note ? ` User's note: ${decision.note}` : '';

          return reply({
            type: OUTPUT.executionDenied,
            reason: `The user rejected this action.${note}`,
          });
        }

        runCtx.approved = decision.action;
      }

      return finish(
        await chain(
          middleware,
          m => m.tool,
          info,
          () => def.run(input, runCtx),
        ),
      );
    } catch (err) {
      if (signal.aborted) throw err;

      return finish(failure(errorMessage(err)));
    }
  }

  /**
   * A tool's result as history keeps it. Its images are stored like attachments, so the history holds a reference to
   * each rather than its bytes; a model that doesn't take images, or a session that can't store them, gets a note.
   */
  private async toolOutput(r: ToolResult): Promise<ToolResultPart['output']> {
    const images = r.images ?? [];
    if (!images.length) return {type: OUTPUT.text, value: r.output};
    const save = this.opts.saveImage;
    const inputs = this.opts.modelInputs ?? {image: true, pdf: false};
    const note = (why: string) => ({
      type: OUTPUT.text,
      value: `${r.output}\n\n[${images.length === 1 ? 'An image' : `${images.length} images`} left out: ${why}.]`,
    });

    if (!inputs.image) return note("this model doesn't take images");
    if (!save) return note("this thread can't show images");

    try {
      const saved = await Promise.all(images.map(image => save(image)));

      return toolImageOutput(r.output, saved);
    } catch (err) {
      return note(`it couldn't be stored (${errorMessage(err)})`);
    }
  }

  /** Asks the client about a gated call. Resolves with the action to run, which the user may have changed. */
  private requestApproval(
    gate: Gate,
    callId: string,
    signal: AbortSignal | undefined = this.abort?.signal,
  ): Promise<ApprovalOutcome> {
    if (this.opts.askApproval)
      return this.opts.askApproval(gate, callId, signal);
    if (signal?.aborted)
      return Promise.resolve({approved: false, note: 'Cancelled'});
    const requestId = randomUUID();
    const suggest = this.opts.permissions?.remember
      ? suggestRules(gate.action)
      : [];

    return new Promise(resolve => {
      // A stopped turn or subagent mustn't stay waiting on a card nobody answers.
      const onAbort = () => {
        if (!this.approvals.delete(requestId)) return;
        this.emit({type: 'approval.resolved', requestId, approved: false});
        resolve({approved: false, note: 'Cancelled'});
      };

      signal?.addEventListener('abort', onAbort, {once: true});

      this.approvals.set(requestId, ({approved, note, revised, remember}) => {
        signal?.removeEventListener('abort', onAbort);

        if (!approved) {
          this.emit({type: 'approval.resolved', requestId, approved});

          return resolve({approved, note});
        }

        let action = gate.action;

        if (revised && gate.revise) {
          try {
            action = gate.revise(revised);
          } catch (err) {
            this.emit({type: 'approval.resolved', requestId, approved: false});

            return resolve({
              approved: false,
              note: `The changed request was invalid: ${errorMessage(err)}`,
            });
          }
        }

        if (remember?.length) this.opts.permissions?.remember?.(remember);

        const changed = action !== gate.action;
        this.emit({
          type: 'approval.resolved',
          requestId,
          approved,
          ...(changed ? {action} : {}),
        });

        resolve({approved, action});
      });

      this.emit({
        type: 'approval.request',
        requestId,
        callId,
        action: gate.action,
        ...(suggest.length ? {suggest} : {}),
      });
    });
  }
}

/** Most Observer calls for one observation after a turn; see `observe`. */
const MAX_OBSERVER_BATCHES = 5;

/** Failed observations in a row after which a too-full turn stops waiting for the Observer; see `keepFitting`. */
const MAX_FORCED_FAILURES = 2;

/** Most of the smaller window one Observer call reads; see `writeObservation`. */
const OBSERVER_BATCH_SHARE = 0.5;

/** Failures in a row after which a failed observation isn't tried again until a turn ends; see `scheduleRetry`. */
const MAX_OBSERVER_RETRIES = 3;

/** Tokens in this many characters, roughly; errs high, so the window isn't overrun. */
function tokens(chars: number): number {
  return Math.ceil(chars / 3.5);
}

function failure(message: string): ToolResult {
  return {ok: false, output: `Error: ${message}`, summary: message};
}

/** Errors a sandbox raises about itself carry `source: 'sandbox'` (see `SandboxError` in @n8n-loop/sandbox). */
function errorSource(err: unknown): 'sandbox' | undefined {
  return (err as {source?: unknown} | null)?.source === 'sandbox'
    ? 'sandbox'
    : undefined;
}

/**
 * Whether the provider refused the request over thinking sent back to it: Anthropic's 400 for a block whose signature
 * no longer matches what comes before it.
 */
function staleThinking(err: unknown): boolean {
  if (RetryError.isInstance(err)) err = err.lastError;

  return (
    APICallError.isInstance(err) &&
    err.statusCode === 400 &&
    /thinking/i.test(err.message) &&
    /signature|bound to a different conversation/i.test(err.message)
  );
}

/**
 * What a failed turn shows. The AI SDK's own messages are about its internals ("Failed to process successful response"
 * means the provider answered 200 but the stream broke or couldn't be parsed), so model call errors get a plain reason
 * and the underlying cause, kept short.
 */
function turnErrorMessage(err: unknown): string {
  // After retries the SDK wraps the last attempt's error.
  if (RetryError.isInstance(err)) err = err.lastError;
  if (!APICallError.isInstance(err)) return errorMessage(err);

  const cause = err.cause === undefined ? '' : errorMessage(err.cause);
  const detail = (cause || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const withDetail = (text: string) =>
    detail && detail !== err.message ? `${text} (${detail})` : text;

  const status = err.statusCode;

  if (status === undefined || status < 300)
    return withDetail(
      'The connection to the model provider dropped mid-response.',
    );
  if (status === 401 || status === 403)
    return `The provider rejected the API key (${status}). Check it in Settings.`;
  if (status === 402 || status === 429)
    return `The provider is rate-limiting or out of credits (${status}): ${err.message}`;
  if (status === 413 || /context|too long|maximum.*tokens/i.test(err.message))
    return `The request was too large for the model (${status}): ${err.message}`;
  if (status >= 500)
    return `The provider had an error (${status}). Try again in a moment.`;

  return `The provider refused the request (${status}): ${err.message}`;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;

  return typeof err === 'string' ? err : JSON.stringify(err);
}

/**
 * OpenAI caches long prompts by itself, but spreads requests over machines; a per-thread key keeps a thread's calls on the
 * machine that holds its cache. Options are keyed by provider, so other providers ignore it.
 */
