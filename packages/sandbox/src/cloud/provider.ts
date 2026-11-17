import type {DirEntry, FileStat} from '../types.ts';

/** What a command run in a cloud box gave back. */
export interface BoxExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  /** The command was ended because it ran past `timeoutMs`. */
  timedOut?: boolean;
}

export interface BoxExecOptions {
  /** Absolute directory inside the box. */
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
}

/**
 * A company that rents out Linux boxes to run a thread in (Daytona first). `CloudSandbox` builds the agent's sandbox and
 * git on these few calls, so another provider only implements this. Paths are absolute paths inside the box.
 */
export interface CloudProvider {
  /** Shown nowhere user-facing; for logs. */
  readonly name: string;
  /** Makes a running box and returns its id. */
  create(opts: {labels: Record<string, string>}): Promise<string>;
  /** Starts the box if it was stopped and waits until it runs. Rejects when it no longer exists. */
  start(id: string): Promise<void>;
  stop(id: string): Promise<void>;
  /** Deletes the box; nothing when it's already gone. */
  delete(id: string): Promise<void>;
  /** The folder in every box that workspaces go under. */
  readonly workdir: string;
  /** Runs a shell command (`sh -c`), ending it after `timeoutMs`. A non-zero exit is a result, not an error. */
  exec(
    id: string,
    command: string,
    opts?: BoxExecOptions,
  ): Promise<BoxExecResult>;
  /** Rejects with an error whose `code` is "ENOENT" when nothing is there. */
  readFile(id: string, abs: string): Promise<string>;
  /** Like `readFile`, but the bytes as they are. */
  readBytes(id: string, abs: string): Promise<Uint8Array>;
  /** Makes missing parent folders. */
  writeFile(id: string, abs: string, data: string): Promise<void>;
  list(id: string, abs: string): Promise<DirEntry[]>;
  stat(id: string, abs: string): Promise<FileStat | undefined>;
  /** A URL that reaches `port` on the box, for previews; absent when the provider can't forward ports. */
  previewUrl?(id: string, port: number): Promise<string>;
}

/** Quotes a value for a POSIX shell. */
export function shq(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * A failure of the sandbox itself (its provider refused a key, a box wouldn't start), not of the agent's work in it.
 * `source` lets a turn that fails on one say so, so clients don't blame the model's key. `status` is the provider's
 * HTTP status, when it answered.
 */
export class SandboxError extends Error {
  readonly source = 'sandbox';

  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'SandboxError';
  }

  /** The provider refused the saved key. */
  get unauthorized(): boolean {
    return this.status === 401 || this.status === 403;
  }
}

export function notFound(abs: string): Error {
  return Object.assign(new Error(`No such file: ${abs}`), {code: 'ENOENT'});
}
