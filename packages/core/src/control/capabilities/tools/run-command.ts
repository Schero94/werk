import {z} from 'zod';

import {
  INLINE_CHARS,
  spillLargeOutput,
} from '../../../execution/tool-output.ts';
import {
  decideExec,
  decideOutsideSandbox,
} from '../../policy/approval-policy.ts';
import {defineTool} from './define-tool.ts';

/** Most of a command's output kept in memory to save; beyond it, the saved file has the sandbox's head and tail. */
const MAX_KEPT_CHARS = 16 * 1024 * 1024;

/** Told to the model when a sandboxed command failed and its output looks like the sandbox refused it. */
const DENIED_HINT =
  '[The sandbox may have blocked this: commands can only write inside the workspace and temp folders. ' +
  'If the command needs to write elsewhere (a CLI writing its logs, config or sign-in under your home folder), ' +
  'run it again with outside_sandbox: true and a justification.]';

export const runCommand = defineTool({
  description:
    'Run a shell command and return its combined stdout/stderr and exit code. ' +
    'Use for builds, tests, git and package managers. Commands are non-interactive.',
  schema: z.object({
    command: z.string().min(1),
    cwd: z
      .string()
      .optional()
      .describe(
        'Workspace directory to run in (default: the first workspace folder)',
      ),
    timeout_ms: z.number().int().min(1000).max(600_000).optional(),
    outside_sandbox: z
      .boolean()
      .optional()
      .describe(
        "Run without the sandbox, with the user's full permissions. Only after the sandbox blocked the command, " +
          'e.g. it failed writing outside the workspace; the user may be asked first.',
      ),
    justification: z
      .string()
      .max(300)
      .optional()
      .describe(
        'With outside_sandbox: one short sentence, shown to the user, on why the command needs it.',
      ),
  }),
  async approval(
    {command, outside_sandbox, justification},
    {policy, workspace},
  ) {
    if (outside_sandbox && workspace.canEscalate) {
      return {
        decision: decideOutsideSandbox(policy),
        action: {
          kind: 'exec',
          command,
          outsideSandbox: true,
          ...(justification && {reason: justification}),
        },
      };
    }

    return {
      decision: decideExec(policy, command),
      action: {kind: 'exec', command},
    };
  },
  paths: ({cwd}) => (cwd ? [cwd] : []),
  async run(
    {command, cwd, timeout_ms, outside_sandbox},
    {sandbox, signal, onOutput, callId},
  ) {
    // The sandbox keeps only the start and end of a long output; keep all of it here, so it can be saved whole.
    let full = '';
    let overflow = false;

    const onChunk = (chunk: string) => {
      onOutput(chunk);
      if (full.length + chunk.length <= MAX_KEPT_CHARS) full += chunk;
      else overflow = true;
    };

    const unsandboxed = Boolean(outside_sandbox && sandbox.canEscalate);
    const r = await sandbox.exec(command, {
      cwd,
      timeoutMs: timeout_ms,
      signal,
      onChunk,
      ...(unsandboxed && {unsandboxed}),
    });

    const status = r.timedOut ? 'timed out' : `exit code ${r.exitCode}`;
    const whole = r.truncated && !overflow && full ? full : r.output;
    const shown =
      whole.length > INLINE_CHARS || r.truncated
        ? await spillLargeOutput(whole, {
            id: callId,
            preview: 'ends',
            force: r.truncated,
          })
        : whole;

    const hint =
      r.sandboxDenied && sandbox.canEscalate ? `\n${DENIED_HINT}` : '';
    const output = `${shown || '(no output)'}\n\n[${status}]${hint}`;

    // The call fails only if it couldn't run the command to the end; the command's own exit code is its result.
    return {
      ok: !r.timedOut,
      output,
      summary: `\`${command}\`${unsandboxed ? ' (outside the sandbox)' : ''} → ${status}`,
    };
  },
});
