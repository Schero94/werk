import type {Sandbox} from '@rokura/protocol';

/**
 * The execution plane as core sees it. The contract lives in @rokura/protocol so implementations (@rokura/sandbox) and
 * core both depend on it, never on each other.
 */
export type {Sandbox} from '@rokura/protocol';

/**
 * The workspace as the intelligence plane may see it: it can look, and run the harness's own read-only lookups (git
 * status, rg), but it can't write files or run commands. Acting on the workspace is the control plane's job, through tools.
 */
export type WorkspaceView = Omit<Sandbox, 'writeFile' | 'exec'>;
