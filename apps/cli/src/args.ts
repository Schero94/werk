import {resolve} from 'node:path';
import {parseArgs} from 'node:util';

import {HARNESS_DEFAULTS} from '@n8n-loop/core';

export type OutputFormat = 'text' | 'json' | 'stream-json';
type CliPolicy = 'yolo' | 'auto' | 'read-only';

function positiveInt(
  flag: string,
  raw: string | undefined,
): number | undefined {
  if (raw === undefined) return undefined;

  const parsed = Number(raw.replace(/_/g, ''));

  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid ${flag} "${raw}". Expected a positive integer.`);
  }

  return parsed;
}

export interface CliOptions {
  help: boolean;
  prompt?: string;
  cwd: string;
  model: string;
  effort?: string;
  memoryModel?: string;
  memory: boolean;
  scriptMode: boolean;
  subagents: boolean;
  policy: CliPolicy;
  maxSteps: number;
  /** Caps the context window, like a thread's context limit in the app; the model's default cap (200k) when absent. */
  contextLimit?: number;
  output: OutputFormat;
  baseUrl?: string;
  resume?: string;
  sessionPersistence: boolean;
  sessionDir?: string;
}

const VALID_POLICIES = new Set<string>(['yolo', 'auto', 'read-only']);
const VALID_OUTPUTS = new Set<string>(['text', 'json', 'stream-json']);
const VALID_EFFORTS = new Set<string>([
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]);

export const DEFAULT_MODEL = 'anthropic/claude-opus-5-5';
export const DEFAULT_MAX_STEPS = HARNESS_DEFAULTS.maxSteps;

export const HELP_TEXT = `Usage: loop -p "<prompt>" [options]

Headless CLI for n8n Loop.

Options:
  -p, --prompt <text>         Prompt to run (reads stdin when omitted)
  --cwd <dir>                 Workspace directory (default: current directory)
  --model <provider/model>    Model to run (default: ${DEFAULT_MODEL})
  --effort <level>            Reasoning effort: low | medium | high | xhigh | max
  --memory-model <prov/mod>   Observer model for observational memory
  --no-memory                 Disable observational memory
  --script-mode               Enable run_script mode (default)
  --no-script-mode            Use standard built-in file/command tools
  --no-subagents              Disable spawn_agent subagents
  --policy <mode>             Approval policy: yolo | auto | read-only (default: yolo)
  --max-steps <n>             Max model steps per turn (default: ${DEFAULT_MAX_STEPS})
  --context-limit <tokens>    Cap the context window (default: the app's, 200k
                              for models with a larger window)
  --output <format>           Output format: text | json | stream-json (default: text)
  --base-url <url>            Custom API endpoint / proxy URL override
  --resume <id>               Resume a saved JSONL session by id or path
  --no-session-persistence    Do not save or load session transcripts
  --session-dir <dir>         Override session storage directory
  -h, --help                  Show this help
`;

/** Parses CLI flags from argv (without the leading node and script paths). */
export function parseCliArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  defaultCwd: string = process.cwd(),
): CliOptions {
  const {values, positionals} = parseArgs({
    args: [...argv],
    allowPositionals: true,
    allowNegative: true,
    options: {
      help: {type: 'boolean', short: 'h', default: false},
      prompt: {type: 'string', short: 'p'},
      cwd: {type: 'string'},
      model: {type: 'string'},
      effort: {type: 'string'},
      'memory-model': {type: 'string'},
      memory: {type: 'boolean', default: true},
      'script-mode': {type: 'boolean', default: true},
      subagents: {type: 'boolean', default: true},
      policy: {type: 'string', default: 'yolo'},
      'max-steps': {type: 'string'},
      'context-limit': {type: 'string'},
      output: {type: 'string', default: 'text'},
      'base-url': {type: 'string'},
      resume: {type: 'string'},
      'session-persistence': {type: 'boolean', default: true},
      'session-dir': {type: 'string'},
    },
  });

  if (values.help) {
    return {
      help: true,
      cwd: resolve(defaultCwd, values.cwd ?? '.'),
      model: values.model ?? env.LOOP_MODEL ?? DEFAULT_MODEL,
      memory: values.memory,
      scriptMode: values['script-mode'],
      subagents: values.subagents,
      policy: 'yolo',
      maxSteps: DEFAULT_MAX_STEPS,
      output: 'text',
      sessionPersistence: values['session-persistence'],
    };
  }

  const policy = values.policy ?? 'yolo';

  if (!VALID_POLICIES.has(policy)) {
    throw new Error(
      `Invalid --policy "${policy}". Expected one of: yolo, auto, read-only.`,
    );
  }

  const output = values.output ?? 'text';

  if (!VALID_OUTPUTS.has(output)) {
    throw new Error(
      `Invalid --output "${output}". Expected one of: text, json, stream-json.`,
    );
  }

  const effort = values.effort;

  if (effort !== undefined && !VALID_EFFORTS.has(effort)) {
    throw new Error(
      `Invalid --effort "${effort}". Expected one of: low, medium, high, xhigh, max.`,
    );
  }

  const maxSteps =
    positiveInt('--max-steps', values['max-steps']) ?? DEFAULT_MAX_STEPS;

  const contextLimit = positiveInt('--context-limit', values['context-limit']);

  const prompt =
    values.prompt ??
    (positionals.length > 0 ? positionals.join(' ') : undefined);

  return {
    help: false,
    prompt,
    cwd: resolve(defaultCwd, values.cwd ?? '.'),
    model: values.model ?? env.LOOP_MODEL ?? DEFAULT_MODEL,
    ...(effort ? {effort} : {}),
    ...(values['memory-model'] ? {memoryModel: values['memory-model']} : {}),
    memory: values.memory,
    scriptMode: values['script-mode'],
    subagents: values.subagents,
    policy: policy as CliPolicy,
    maxSteps,
    ...(contextLimit ? {contextLimit} : {}),
    output: output as OutputFormat,
    ...(values['base-url'] ? {baseUrl: values['base-url']} : {}),
    ...(values.resume ? {resume: values.resume} : {}),
    sessionPersistence: values['session-persistence'],
    ...(values['session-dir']
      ? {sessionDir: resolve(defaultCwd, values['session-dir'])}
      : {}),
  };
}
