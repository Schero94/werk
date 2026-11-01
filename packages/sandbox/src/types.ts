export interface ExecOptions {
  /** Workspace path to run in; defaults to the first mount. */
  cwd?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onChunk?: (chunk: string) => void;
}

export interface ExecResult {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
  truncated: boolean;
}

export interface RunOptions {
  /** Absolute directory to run in. */
  cwd: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Most bytes kept of stdout; more fails the run. 16 MiB by default. */
  maxBuffer?: number;
}

export interface RunResult {
  /** The program's exit code; programs like rg and git use non-zero codes for ordinary outcomes. */
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

export interface DirEntry {
  name: string;
  dir: boolean;
}

export interface FileStat {
  size: number;
  mtimeMs: number;
}

/** Where commands run, for telling the model. */
export interface Platform {
  os: string;
  release: string;
  shell: string;
}

/** A folder the agent can work in. */
export interface Mount {
  /** First path segment that addresses this folder when the workspace has several. */
  readonly name: string;
  /** Absolute, symlink-resolved folder path. */
  readonly path: string;
}

export interface Location {
  mount: Mount;
  /** Absolute, symlink-resolved path inside the mount. */
  abs: string;
}

/**
 * The folders an agent may read and write. With one mount, workspace paths are relative to it.
 * With several, they start with a mount name ("api/src/index.ts"), as if the folders sat side by side.
 */
export interface Sandbox {
  readonly mounts: readonly Mount[];
  /** Human-readable description of the isolation in effect. */
  readonly description: string;
  /** Resolves a workspace path to an absolute one, throwing if it falls outside every mount. */
  resolve(workspacePath: string): string;
  /** Like `resolve`, except the root of a multi-folder workspace expands to every mount. */
  locate(workspacePath: string): Location[];
  readFile(workspacePath: string): Promise<string>;
  writeFile(workspacePath: string, data: string): Promise<void>;
  exec(command: string, opts?: ExecOptions): Promise<ExecResult>;
  /**
   * Runs a program directly, without a shell, for the harness's own read-only lookups (rg, git status). Rejects with an
   * error whose `code` is "ENOENT" when the program isn't installed; a non-zero exit is a result, not an error.
   */
  run(
    file: string,
    args: readonly string[],
    opts: RunOptions,
  ): Promise<RunResult>;
  /** The entries of an absolute directory. */
  readDir(abs: string): Promise<DirEntry[]>;
  /** Size and modification time of an absolute path, or undefined when nothing is there. */
  stat(abs: string): Promise<FileStat | undefined>;
  /** Reads an absolute path the harness itself wrote or chose, such as a saved tool output or AGENTS.md. */
  readAbsolute(abs: string): Promise<string>;
  readonly platform: Platform;
}

export type IsolationMode = 'auto' | 'seatbelt' | 'none';

export interface LocalSandboxOptions {
  /** A single folder. Ignored when `mounts` is given. */
  root?: string;
  mounts?: {name: string; path: string}[];
  isolation?: IsolationMode;
  /** `true` is `"full"`, `false` is `"off"`. `"git"` allows only SSH, HTTP(S) and git ports (and DNS). */
  allowNetwork?: boolean | 'off' | 'git' | 'full';
  maxOutputBytes?: number;
}
