import { randomUUID } from "node:crypto";
import {
  type ApprovalPolicy,
  type Attachment,
  ClientMsg,
  type CoreEvent,
  type CoreEventInput,
  type MessageIntent,
  type PendingAction,
  STEERED,
  type TurnStatus,
  type Usage,
} from "@rokura/protocol";
import type { Sandbox } from "@rokura/sandbox";
import { type LanguageModel, type ModelMessage, streamText, type ToolResultPart } from "ai";
import { contextBreakdown, type PromptSizes, promptSizes, toolSizes } from "../context/context-breakdown.ts";
import { type AgentRole, buildSystemPrompt, type PromptSection } from "../context/system-prompt.ts";
import type { ProviderOptions } from "../models/model-config.ts";
import type { Gate, ToolContext, ToolResult } from "../tools/define-tool.ts";
import { builtinTools, modelToolSet, type Tools } from "../tools/registry.ts";
import { type AttachmentReader, type ModelInputs, resolveAttachments, userContent } from "./attachments.ts";
import { closeUnansweredCalls, lastAssistantText } from "./history.ts";

/** Cap on tool output copied into events, so large reads don't flood clients. */
const MAX_EVENT_OUTPUT = 50_000;

/** Most calls from one model reply that run at the same time. */
const MAX_PARALLEL_CALLS = 8;

/**
 * The conversation as it changed since the last checkpoint: `messages` replace the history from index `at` on (see
 * `applyCheckpoint`). It almost always only grows, so `at` is usually where the last checkpoint ended. `pending` holds the
 * results already in for the calls of a model reply still being worked through; it replaces the previous checkpoint's, and
 * is empty once the step's results are in `messages`.
 */
export interface Checkpoint {
  at: number;
  messages: ModelMessage[];
  pending: ToolResultPart[];
}

/** How a turn ended, for hosts that run one and wait for it, such as a subagent's parent. */
export interface TurnResult {
  status: TurnStatus;
  /** The final reply's text. */
  text: string;
  usage: Usage;
  durationMs: number;
  error?: string;
}

export interface SessionOptions {
  model: LanguageModel;
  /** Provider-specific request options, e.g. the reasoning effort. */
  providerOptions?: ProviderOptions;
  sandbox: Sandbox;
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
  /** Tools beyond the built-in ones, such as MCP tools, loaded when the first turn starts. */
  loadTools?: () => Promise<ExtraTools>;
  /** Who the agent is and how it works; the main agent's by default. */
  role?: AgentRole;
  /** Groups model calls that share a prompt prefix, for providers that route on it; the session id by default. */
  cacheKey?: string;
  /** Reads attached files. Without it, messages with attachments are refused. */
  readAttachment?: AttachmentReader;
  /** What the model accepts beyond text; other attachments reach it as text or as a note naming the file. */
  modelInputs?: ModelInputs;
  onEvent: (event: CoreEvent) => void;
  /**
   * Called each time the conversation moves on: the user's message, each model reply, each tool result. A host that
   * saves it before returning loses at most the step in progress if the app dies.
   */
  onCheckpoint?: (checkpoint: Checkpoint) => void;
}

export interface ExtraTools {
  tools: Tools;
  /** What the model should know about where these tools come from, placed in the system prompt by slot. */
  sections?: PromptSection[];
}

const NO_EXTRA_TOOLS: ExtraTools = { tools: {} };

/** Several sources of extra tools as one. */
export function mergeExtraTools(...parts: ExtraTools[]): ExtraTools {
  const sections = parts.flatMap((p) => p.sections ?? []);
  return { tools: Object.assign({}, ...parts.map((p) => p.tools)), ...(sections.length ? { sections } : {}) };
}

type ApprovalDecision = { approved: boolean; note?: string; revised?: PendingAction };

interface PendingCall {
  toolCallId: string;
  toolName: string;
  input: unknown;
  error?: string;
}

export class Session {
  readonly id: string;
  private readonly opts: SessionOptions & { policy: ApprovalPolicy; maxSteps: number };
  private readonly messages: ModelMessage[] = [];
  private readonly approvals = new Map<string, (d: ApprovalDecision) => void>();
  private tools: Tools;
  private systemPrompt: string | undefined;
  private promptSizes: PromptSizes | undefined;
  private toolsStale = false;
  private abort: AbortController | undefined;
  /** Messages the user steered the running turn with, waiting for the agent's next step. */
  private readonly steers: { text: string; attachments: Attachment[] }[] = [];
  private seq: number;
  /** How much of `messages` the last checkpoint covered. */
  private checkpointed: number;

  constructor({ id, history, firstSeq, ...opts }: SessionOptions) {
    this.id = id ?? randomUUID();
    this.opts = { policy: "ask", maxSteps: 100, ...opts };
    this.tools = opts.tools ?? builtinTools;
    this.seq = firstSeq ?? 0;
    if (history) this.messages.push(...history);
    this.checkpointed = this.messages.length;
    // Resuming a turn that never finished: its calls without results were cut off mid-run.
    this.closeCalls(() => "interrupted");
  }

  get running(): boolean {
    return this.abort !== undefined;
  }

  /** The conversation so far, in a form that can be passed back as `history`. */
  get history(): readonly ModelMessage[] {
    return this.messages;
  }

  /** Entry point for all client messages, regardless of transport. */
  async handle(raw: unknown): Promise<void> {
    const msg = ClientMsg.parse(raw);
    switch (msg.type) {
      case "session.message":
        await this.runTurn(msg.text, msg.attachments ?? [], msg.intent);
        return;
      case "approval.respond":
        this.approvals.get(msg.requestId)?.({
          approved: msg.decision === "approve",
          note: msg.note,
          revised: msg.revised,
        });
        this.approvals.delete(msg.requestId);
        return;
      case "session.cancel":
        this.cancel();
        return;
    }
  }

  /** Runs one turn and resolves with how it ended. Aborting `signal` cancels it. */
  async run(text: string, signal?: AbortSignal): Promise<TurnResult> {
    if (signal?.aborted) throw new Error("Cancelled before it started");
    const onAbort = () => this.cancel();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      return await this.runTurn(text, []);
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  }

  /** Loads the extra tools and their prompt sections again when the next turn starts, e.g. after MCP servers changed. */
  reloadTools(): void {
    this.toolsStale = true;
  }

  /**
   * Adds a message to the running turn without stopping it: the model gets it before its next call, once the current
   * calls are done. Returns false when no turn is running. Messages the turn ends before taking are dropped; the
   * `turn.steered` event says which ones it took.
   */
  steer(text: string, attachments: Attachment[] = []): boolean {
    if (!this.running) return false;
    if (attachments.length && !this.opts.readAttachment) throw new Error("This session can't receive attachments");
    this.steers.push({ text, attachments });
    return true;
  }

  cancel(): void {
    this.abort?.abort();
    for (const resolve of this.approvals.values()) resolve({ approved: false, note: "Cancelled by user" });
    this.approvals.clear();
  }

  private emit(event: CoreEventInput): void {
    this.opts.onEvent({ ...event, sessionId: this.id, seq: this.seq++ } as CoreEvent);
  }

  private checkpoint(pending: readonly ToolResultPart[] = []): void {
    if (!this.opts.onCheckpoint) return;
    const at = this.checkpointed;
    this.checkpointed = this.messages.length;
    this.opts.onCheckpoint({ at, messages: this.messages.slice(at), pending: [...pending] });
  }

  /** Answers the last reply's calls that have no result, so the history stays valid; the next checkpoint covers it. */
  private closeCalls(why: Parameters<typeof closeUnansweredCalls>[1]): void {
    const changed = closeUnansweredCalls(this.messages, why);
    if (changed !== -1) this.checkpointed = Math.min(this.checkpointed, changed);
  }

  private async runTurn(text: string, attachments: Attachment[], intent?: MessageIntent): Promise<TurnResult> {
    if (this.running) throw new Error("A turn is already running in this session");
    const read = this.opts.readAttachment;
    if (attachments.length && !read) throw new Error("This session can't receive attachments");
    const abort = new AbortController();
    this.abort = abort;
    const usage: Usage = { inputTokens: 0, outputTokens: 0 };
    const startedAt = Date.now();
    const turnStart = this.messages.length;
    /** Results of the current step's calls, before they join the history as one tool message. */
    const pending: ToolResultPart[] = [];
    const finish = (status: TurnStatus, error?: string, withdrawn?: boolean): TurnResult => {
      const result: TurnResult = {
        status,
        text: lastAssistantText(this.messages.slice(turnStart)),
        usage,
        durationMs: Date.now() - startedAt,
        ...(error ? { error } : {}),
      };
      this.emit({
        type: "turn.finished",
        status,
        ...(error ? { error } : {}),
        usage,
        durationMs: result.durationMs,
        ...(withdrawn ? { withdrawn } : {}),
      });
      return result;
    };

    this.emit({
      type: "turn.started",
      at: startedAt,
      text,
      ...(attachments.length ? { attachments } : {}),
      ...(intent ? { intent } : {}),
    });
    /** The seq after `turn.started`; still the next one while the agent hasn't said or done anything. */
    const quietSeq = this.seq;

    try {
      const inputs = this.opts.modelInputs ?? { image: true, pdf: false };
      this.messages.push({ role: "user", content: read ? await userContent(text, attachments, read, inputs) : text });
      this.checkpoint();
      if (!this.systemPrompt || this.toolsStale) {
        this.toolsStale = false;
        const extra = await (this.opts.loadTools?.() ?? NO_EXTRA_TOOLS);
        const built = await buildSystemPrompt(this.opts.sandbox, this.opts.policy, extra.sections, this.opts.role);
        this.tools = { ...extra.tools, ...(this.opts.tools ?? builtinTools) };
        this.systemPrompt = built.prompt;
        const prompt = promptSizes(built, extra.sections);
        const toolParts = toolSizes(this.tools);
        this.promptSizes = {
          ...prompt,
          ...toolParts,
          // The skills and MCP prompt sections count with the tool definitions they describe.
          skills: (prompt.skills ?? 0) + (toolParts.skills ?? 0),
          mcp: (prompt.mcp ?? 0) + (toolParts.mcp ?? 0),
        };
      }

      for (let step = 0; step < this.opts.maxSteps; step++) {
        const calls = await this.modelStep(abort.signal, usage);
        this.checkpoint();
        if (calls.length === 0) {
          // The user steered while the agent was giving its final reply: it answers that before finishing.
          if (await this.takeSteers()) continue;
          return finish("completed");
        }
        await this.runTools(calls, abort.signal, usage, pending);
        const order = new Map(calls.map((c, i) => [c.toolCallId, i]));
        pending.sort((a, b) => (order.get(a.toolCallId) ?? 0) - (order.get(b.toolCallId) ?? 0));
        this.messages.push({ role: "tool", content: pending.splice(0) });
        this.checkpoint();
        await this.takeSteers();
      }
      return finish("step-limit");
    } catch (err) {
      // Stopped before the agent said or did anything: take the turn back, so the user can edit and resend the message.
      // Messages the app wrote (e.g. continuing an interrupted turn) aren't the user's to edit, so those stay.
      if (abort.signal.aborted && !intent && this.seq === quietSeq) {
        this.messages.length = turnStart;
        this.checkpointed = Math.min(this.checkpointed, turnStart);
        this.checkpoint();
        return finish("cancelled", undefined, true);
      }
      // Keep the results already in, and tell the model what happened to the rest.
      if (pending.length) this.messages.push({ role: "tool", content: pending.splice(0) });
      this.closeCalls(() => (abort.signal.aborted ? "cancelled" : "interrupted"));
      this.checkpoint();
      return abort.signal.aborted ? finish("cancelled") : finish("failed", errorMessage(err));
    } finally {
      this.abort = undefined;
      this.steers.length = 0;
    }
  }

  /** Adds the messages the user steered with to the conversation, between two steps. False when there were none. */
  private async takeSteers(): Promise<boolean> {
    if (this.steers.length === 0) return false;
    const read = this.opts.readAttachment;
    const inputs = this.opts.modelInputs ?? { image: true, pdf: false };
    while (this.steers.length) {
      const { text, attachments } = this.steers[0]!;
      const content = read ? await userContent(text, attachments, read, inputs) : text;
      this.steers.shift();
      this.emit({
        type: "turn.steered",
        at: Date.now(),
        text,
        ...(attachments.length ? { attachments } : {}),
      });
      this.messages.push({ role: "user", content, providerOptions: STEERED });
    }
    this.checkpoint();
    return true;
  }

  /** One model call. Streams text to the client and returns the tool calls the model made. */
  private async modelStep(signal: AbortSignal, usage: Usage): Promise<PendingCall[]> {
    const result = streamText({
      model: this.opts.model,
      providerOptions: withCacheKey(this.opts.providerOptions, this.opts.cacheKey ?? this.id),
      system: this.systemPrompt,
      messages: this.opts.readAttachment
        ? await resolveAttachments(this.messages, this.opts.readAttachment)
        : this.messages,
      tools: modelToolSet(this.tools),
      abortSignal: signal,
    });

    const calls: PendingCall[] = [];
    let streamError: unknown;
    for await (const part of result.fullStream) {
      switch (part.type) {
        case "text-delta":
          this.emit({ type: "assistant.delta", text: part.text });
          break;
        case "tool-call":
          calls.push({
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            input: part.input,
            error: part.invalid ? errorMessage(part.error) : undefined,
          });
          break;
        case "finish": {
          const input = part.totalUsage.inputTokens ?? 0;
          const output = part.totalUsage.outputTokens ?? 0;
          usage.inputTokens += input;
          usage.outputTokens += output;
          // Each call resends the whole conversation, so this call's input plus its reply is the context size.
          if (input > 0) {
            this.emit({
              type: "context.updated",
              contextTokens: input + output,
              breakdown: contextBreakdown(this.promptSizes ?? { system: 0, rules: 0 }, this.messages, input, output),
              step: {
                inputTokens: input,
                outputTokens: output,
                cacheReadTokens: part.totalUsage.inputTokenDetails?.cacheReadTokens ?? 0,
                cacheWriteTokens: part.totalUsage.inputTokenDetails?.cacheWriteTokens ?? 0,
              },
            });
          }
          break;
        }
        case "error":
          streamError ??= part.error;
          break;
      }
    }
    if (signal.aborted) throw new Error("aborted");
    if (streamError) throw streamError;

    const responseMessages = await result.responseMessages;
    this.messages.push(...responseMessages);

    // The SDK already answers some invalid calls itself; don't answer those twice.
    const answered = new Set(
      responseMessages.flatMap((m) =>
        m.role === "tool" ? m.content.flatMap((p) => (p.type === "tool-result" ? [p.toolCallId] : [])) : [],
      ),
    );
    return calls.filter((c) => !answered.has(c.toolCallId));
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
      while (end < calls.length && end - i < MAX_PARALLEL_CALLS && this.concurrent(calls[end]!)) end++;
      if (end === i) {
        await runOne(calls[i]!);
        i++;
        continue;
      }
      const settled = await Promise.allSettled(calls.slice(i, end).map(runOne));
      const failed = settled.find((s): s is PromiseRejectedResult => s.status === "rejected");
      if (failed) throw failed.reason;
      i = end;
    }
  }

  private concurrent(call: PendingCall): boolean {
    const def = Object.hasOwn(this.tools, call.toolName) ? this.tools[call.toolName] : undefined;
    return Boolean(def?.concurrent && !call.error);
  }

  private async runTool(call: PendingCall, signal: AbortSignal, usage: Usage): Promise<ToolResultPart> {
    const { toolCallId, toolName } = call;
    const reply = (output: ToolResultPart["output"]): ToolResultPart => ({
      type: "tool-result",
      toolCallId,
      toolName,
      output,
    });
    const finish = (r: ToolResult) => {
      const output =
        r.output.length > MAX_EVENT_OUTPUT ? `${r.output.slice(0, MAX_EVENT_OUTPUT)}\n[truncated]` : r.output;
      this.emit({ type: "tool.finished", callId: toolCallId, ok: r.ok, summary: r.summary, output });
      return reply({ type: "text", value: r.output });
    };

    this.emit({ type: "tool.started", callId: toolCallId, tool: toolName, input: call.input });

    const def = Object.hasOwn(this.tools, toolName) ? this.tools[toolName] : undefined;
    if (!def) return finish(failure(`Unknown tool "${toolName}"`));
    if (call.error) return finish(failure(`Invalid arguments: ${call.error}`));

    const parsed = def.parse(call.input);
    if (!parsed.ok) return finish(failure(`Invalid arguments: ${parsed.error}`));
    const { input } = parsed;

    const ctx: ToolContext = {
      sandbox: this.opts.sandbox,
      policy: this.opts.policy,
      signal,
      callId: toolCallId,
      onOutput: (chunk) => this.emit({ type: "tool.output", callId: toolCallId, chunk }),
      onAgent: (event) => {
        // A subagent's tokens are part of what this turn cost.
        if (event.type === "agent.step") {
          usage.inputTokens += event.step.inputTokens;
          usage.outputTokens += event.step.outputTokens;
        }
        this.emit({ ...event, callId: toolCallId });
      },
    };

    try {
      const gate = def.approval ? await def.approval(input, ctx) : null;
      if (gate?.decision === "deny") {
        this.emit({ type: "tool.finished", callId: toolCallId, ok: false, summary: "Blocked by read-only policy" });
        return reply({
          type: "execution-denied",
          reason: `The "${this.opts.policy}" approval policy does not allow this action.`,
        });
      }
      if (gate?.decision === "ask") {
        const decision = await this.requestApproval(gate, toolCallId);
        if (!decision.approved) {
          this.emit({ type: "tool.finished", callId: toolCallId, ok: false, summary: "Rejected by user" });
          const note = decision.note ? ` User's note: ${decision.note}` : "";
          return reply({ type: "execution-denied", reason: `The user rejected this action.${note}` });
        }
        ctx.approved = decision.action;
      }
      return finish(await def.run(input, ctx));
    } catch (err) {
      if (signal.aborted) throw err;
      return finish(failure(errorMessage(err)));
    }
  }

  /** Asks the client about a gated call. Resolves with the action to run, which the user may have changed. */
  private requestApproval(
    gate: Gate,
    callId: string,
  ): Promise<{ approved: false; note?: string } | { approved: true; action: PendingAction }> {
    const requestId = randomUUID();
    return new Promise((resolve) => {
      this.approvals.set(requestId, ({ approved, note, revised }) => {
        if (!approved) {
          this.emit({ type: "approval.resolved", requestId, approved });
          return resolve({ approved, note });
        }
        let action = gate.action;
        if (revised && gate.revise) {
          try {
            action = gate.revise(revised);
          } catch (err) {
            this.emit({ type: "approval.resolved", requestId, approved: false });
            return resolve({ approved: false, note: `The changed request was invalid: ${errorMessage(err)}` });
          }
        }
        const changed = action !== gate.action;
        this.emit({ type: "approval.resolved", requestId, approved, ...(changed ? { action } : {}) });
        resolve({ approved, action });
      });
      this.emit({ type: "approval.request", requestId, callId, action: gate.action });
    });
  }
}

function failure(message: string): ToolResult {
  return { ok: false, output: `Error: ${message}`, summary: message };
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return typeof err === "string" ? err : JSON.stringify(err);
}

/**
 * OpenAI caches long prompts by itself, but spreads requests over machines; a per-thread key keeps a thread's calls on the
 * machine that holds its cache. Options are keyed by provider, so other providers ignore it.
 */
function withCacheKey(options: ProviderOptions | undefined, key: string): ProviderOptions {
  return { ...options, openai: { promptCacheKey: key, ...options?.openai } };
}
