import {z} from 'zod';

import {
  INLINE_CHARS,
  spillLargeOutput,
} from '../../../execution/tool-output.ts';
import {decideExec} from '../../policy/approval-policy.ts';
import {defineTool} from './define-tool.ts';

/** Most of a command's output kept in memory to save; beyond it, the saved file has the sandbox's head and tail. */
const MAX_KEPT_CHARS = 16 * 1024 * 1024;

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
  }),
  async approval({command}, {policy}) {
    return {
      decision: decideExec(policy, command),
      action: {kind: 'exec', command},
    };
  },
  async run({command, cwd, timeout_ms}, {sandbox, signal, onOutput, callId}) {
    // The sandbox keeps only the start and end of a long output; keep all of it here, so it can be saved whole.
    let full = '';
    let overflow = false;

    const onChunk = (chunk: string) => {
      onOutput(chunk);
      if (full.length + chunk.length <= MAX_KEPT_CHARS) full += chunk;
      else overflow = true;
    };

    const r = await sandbox.exec(command, {
      cwd,
      timeoutMs: timeout_ms,
      signal,
      onChunk,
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

    const output = `${shown || '(no output)'}\n\n[${status}]`;

    // The call fails only if it couldn't run the command to the end; the command's own exit code is its result.
    return {ok: !r.timedOut, output, summary: `\`${command}\` → ${status}`};
  },
});
