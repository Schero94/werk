/** A shell to start: where, how big, with what environment, and where its output and its end go. */
export interface ShellSpec {
  /** The folder it starts in, as the machine running it names it. */
  cwd: string;
  cols: number;
  rows: number;
  /** Added to what the machine gives a login shell; the host's own environment is never passed on. */
  env: Record<string, string>;
  onData(data: string): void;
  /** Once, when the shell ends by itself. Not called for `kill`. */
  onExit(exitCode: number): void;
}

/** A running shell. Its calls don't throw: one that's gone ignores them. */
export interface Shell {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

/**
 * Starts shells on one kind of machine: this computer (node-pty, given by the desktop app, which alone may open them)
 * or a project's cloud machine (its provider's terminal). The host keeps tabs and output the same way for both.
 */
export type ShellOpener = (spec: ShellSpec) => Promise<Shell>;
