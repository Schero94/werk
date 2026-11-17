import type {
  AgentEventInput,
  ApprovalPolicy,
  PendingAction,
} from '@n8n-loop/protocol';
import type {FlexibleSchema} from 'ai';
import {toJSONSchema, type z} from 'zod';

import type {Jobs} from '../../../execution/jobs.ts';
import type {Sandbox, WorkspaceView} from '../../../execution/sandbox.ts';
import type {ToolSpec, ToolSpecs} from '../../../intelligence/tool-view.ts';
import type {Spawn} from '../../loop/types.ts';
import type {Decision} from '../../policy/approval-policy.ts';

/**
 * What a tool's approval check gets: the policy and a read-only look at the workspace. It decides; it can't write files
 * or run commands.
 */
export interface PolicyContext {
  policy: ApprovalPolicy;
  /**
   * For a subagent, the policy of the thread that started it. A read-only subagent's reads are asked about only when
   * the parent would ask about them.
   */
  parentPolicy?: ApprovalPolicy;
  workspace: WorkspaceView;
  signal: AbortSignal;
}

/** What running a tool gets: the sandbox to act in, but never the policy. Approval has already happened. */
export interface RunContext {
  sandbox: Sandbox;
  signal: AbortSignal;
  onOutput: (chunk: string) => void;
  /** The model's id for this call. */
  callId?: string;
  /** The action the user approved for this call, possibly changed from the one the tool asked about. */
  approved?: PendingAction;
  /** The thread's background commands; absent where commands can't outlive their call (subagents, cloud sandboxes). */
  jobs?: Jobs;
}

/**
 * A run context that can start child runs, for tools whose execution is another loop (subagents). The session passes
 * one when it can spawn; such tools check for it with `canSpawn`.
 */
export interface SpawnContext extends RunContext {
  /** Starts a child run on the same engine. */
  spawn: Spawn;
  /** Reports the progress of a subagent this call runs; the session ties it to the call. */
  onAgent: (event: AgentEventInput) => void;
}

export const canSpawn = (ctx: RunContext): ctx is SpawnContext =>
  typeof (ctx as Partial<SpawnContext>).spawn === 'function';

export interface ToolResult {
  ok: boolean;
  /** Full text returned to the model. */
  output: string;
  /** One-line summary for UIs. */
  summary: string;
  /**
   * Images the model should see with `output`, e.g. a screenshot. The session stores them outside the history and
   * sends them as images when the model takes images in tool results; otherwise `output` gets a note saying so.
   */
  images?: ToolImage[];
}

/** An image a tool hands the model. */
export interface ToolImage {
  data: Uint8Array;
  /** One of image/png, image/jpeg, image/gif, image/webp. */
  mediaType: string;
}

export interface Gate {
  decision: Decision;
  action: PendingAction;
  /** Accepts a version of `action` the user changed before approving, or throws why it can't be used. Without it, changes are ignored. */
  revise?: (revised: PendingAction) => PendingAction;
}

export interface ToolDef<S extends z.ZodType> {
  description: string;
  schema: S;
  /**
   * Calls can run at the same time as other such calls from the same model reply. Only for tools that never ask for
   * approval and don't change anything another call could be reading.
   */
  concurrent?: boolean;
  /** Returns the action to approve, or null if the call never needs approval. */
  approval?: (input: z.infer<S>, ctx: PolicyContext) => Promise<Gate | null>;
  run: (input: z.infer<S>, ctx: RunContext) => Promise<ToolResult>;
  /** See `Tool.files`. */
  files?: (input: z.infer<S>) => string[];
  /** See `ToolPolicy.paths`; defaults to `files`. */
  paths?: (input: z.infer<S>) => string[];
  /** See `Tool.display`. */
  display?: (input: unknown) => ToolDisplay | undefined;
}

/** The tool name and input a call is shown with to clients, in place of the ones the model used. */
export interface ToolDisplay {
  tool: string;
  input: unknown;
}

export const defineTool = <S extends z.ZodType>(def: ToolDef<S>) => def;

/** The control plane's half of a tool: whether and how a call may run, and how it's shown. */
export interface ToolPolicy {
  /** See `ToolDef.concurrent`. */
  concurrent?: boolean;
  /**
   * The tool only reads, by its source's own account (an MCP server's read-only hint). Subagents get such tools and no
   * others from a connected service.
   */
  readOnly?: boolean;
  approval?: (input: unknown, ctx: PolicyContext) => Promise<Gate | null>;
  /**
   * The workspace paths a call reaches, from its parsed input. One outside the workspace is asked about before the
   * tool's own approval, and allowing it lets the sandbox reach that folder.
   */
  paths?: (input: unknown) => string[];
  /**
   * How a call shows in client events, for tools that stand in for others: an `mcp_call` shows as the MCP tool it
   * ran. Gets the model's raw input; undefined keeps the call as the model made it.
   */
  display?: (input: unknown) => ToolDisplay | undefined;
}

/** The execution plane's half of a tool: doing the work in the sandbox or an external service. */
export type ToolRun = (input: unknown, ctx: RunContext) => Promise<ToolResult>;

/**
 * A tool as a session runs it, whether built in or provided by an MCP server, split by plane: `spec` is what the model
 * sees, `policy` what the control plane checks, `run` what executes.
 */
export interface Tool {
  spec: ToolSpec;
  policy: ToolPolicy;
  run: ToolRun;
}

export function toolFromDef<S extends z.ZodType>(def: ToolDef<S>): Tool {
  return {
    spec: {
      description: def.description,
      inputSchema: def.schema as FlexibleSchema<unknown>,
      jsonSchema: toJSONSchema(def.schema),
      parse(input) {
        const parsed = def.schema.safeParse(input);

        return parsed.success
          ? {ok: true, input: parsed.data}
          : {ok: false, error: parsed.error.message};
      },
      ...(def.files ? {files: def.files as ToolSpec['files']} : {}),
    },
    policy: {
      ...(def.concurrent ? {concurrent: true} : {}),
      ...(def.approval
        ? {approval: def.approval as ToolPolicy['approval']}
        : {}),
      ...(def.display ? {display: def.display} : {}),
      ...((def.paths ?? def.files)
        ? {paths: (def.paths ?? def.files) as ToolPolicy['paths']}
        : {}),
    },
    run: def.run as ToolRun,
  };
}

const specCache = new WeakMap<object, ToolSpecs>();

/** The model's view of a tool set. Stable per set, so size measurements keyed on it stay cached. */
export function specsOf(tools: Readonly<Record<string, Tool>>): ToolSpecs {
  let specs = specCache.get(tools);

  if (!specs) {
    specs = Object.fromEntries(
      Object.entries(tools).map(([name, t]) => [name, t.spec]),
    );

    specCache.set(tools, specs);
  }

  return specs;
}

export const ok = (output: string, summary: string): ToolResult => ({
  ok: true,
  output,
  summary,
});
export const fail = (message: string): ToolResult => ({
  ok: false,
  output: `Error: ${message}`,
  summary: message,
});

export {clip} from '../../../shared/text.ts';
