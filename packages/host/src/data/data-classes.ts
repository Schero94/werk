/**
 * Everything a host keeps, what it belongs to, and where it goes once it isn't a file. Account data follows the user to
 * every device (and the cloud); thread data belongs to one thread and goes where the thread does; host data only means
 * something on this computer and never leaves it.
 *
 * Kept as a table so a new thing a host saves has to be placed here, and the backends (files, PGlite, Cloud SQL) agree
 * on it. `storage` names the part of `Storage` that keeps it today.
 */
export type DataClass = 'account' | 'thread' | 'host';

/** A record in a table, an entry in an append-only log, a whole document, or bytes kept as a file (later GCS). */
export type DataTarget = 'row' | 'event' | 'document' | 'log' | 'blob';

export interface DataKind {
  /** Where it's kept in the data folder today. */
  file: string;
  class: DataClass;
  target: DataTarget;
  /** The part of Storage it's behind; absent for blobs, which stay files. */
  storage?: 'workspace' | 'threadLog' | 'documents' | 'logs';
  note?: string;
}

export const DATA_KINDS: readonly DataKind[] = [
  // Workspace
  {
    file: 'workspace.json projects',
    class: 'account',
    target: 'row',
    storage: 'workspace',
    note: "Folder and worktree paths are split out into this host's binding.",
  },
  {
    file: 'workspace.json (project paths)',
    class: 'host',
    target: 'row',
    storage: 'workspace',
    note: 'hostBindings: {hostId, projectId, sources, worktrees}.',
  },
  {
    file: 'workspace.json threads',
    class: 'account',
    target: 'row',
    storage: 'workspace',
  },
  {
    file: 'workspace.json activeProjectId/activeThreadId',
    class: 'host',
    target: 'row',
    storage: 'workspace',
    note: "Each host's own selection.",
  },

  // Threads
  {
    file: 'threads/<id>.json, <id>.journal.jsonl',
    class: 'thread',
    target: 'event',
    storage: 'threadLog',
  },
  {
    file: 'threads/<id>/ (attachments, pages, code guides)',
    class: 'thread',
    target: 'blob',
  },
  {file: 'threads/<id>/agents, turns', class: 'thread', target: 'blob'},

  // Settings and secrets
  {
    file: 'settings.json',
    class: 'account',
    target: 'document',
    storage: 'documents',
    note: 'Secrets in it are encrypted with env.cipher (Cloud KMS in the cloud).',
  },
  {
    file: 'auth.json',
    class: 'account',
    target: 'document',
    storage: 'documents',
    note: 'Model logins and MCP OAuth tokens, encrypted.',
  },
  {
    file: '~/.n8n-loop/mcp.json (servers reached by URL)',
    class: 'account',
    target: 'document',
    storage: 'documents',
    note: 'mcp/servers.json once storage.accountMcp is on.',
  },
  {
    file: '~/.n8n-loop/mcp.json (servers that run a command)',
    class: 'host',
    target: 'blob',
    note: 'Stays a file on this computer.',
  },

  // Memory
  {
    file: 'memory/memory.json',
    class: 'account',
    target: 'document',
    storage: 'documents',
  },
  {
    file: 'memory/history.jsonl',
    class: 'account',
    target: 'log',
    storage: 'logs',
  },
  {
    file: 'memory/reads.json',
    class: 'account',
    target: 'document',
    storage: 'documents',
  },
  {
    file: 'memory/watch.json, evidence.json, moment-words.json, dreaming.json, imported.json',
    class: 'account',
    target: 'document',
    storage: 'documents',
  },
  {
    file: 'memory/watch-audit.jsonl, calls.jsonl',
    class: 'account',
    target: 'log',
    storage: 'logs',
  },

  // Skills
  {
    file: 'skills/ (learned skills, their scripts and state)',
    class: 'account',
    target: 'blob',
    note: 'Folders the agent runs scripts from, so they stay files where the agent runs.',
  },

  // What the app was left showing that matters: drafts, each place's last view, each project's place and side
  {
    file: 'view-state.json',
    class: 'account',
    target: 'document',
    storage: 'documents',
    note: 'Was the window’s localStorage; copied in once. Pure looks (theme, widths) stay in the window.',
  },

  // Bots (they replaced automations, whose automations.json is moved into bots once and set aside)
  {
    file: 'bots.json',
    class: 'account',
    target: 'document',
    storage: 'documents',
  },
  {
    file: 'bots/<id>/ (attached files)',
    class: 'account',
    target: 'blob',
  },

  // Usage
  {
    file: 'usage/YYYY-MM.jsonl',
    class: 'account',
    target: 'log',
    storage: 'logs',
  },

  // This computer only
  {file: 'host-id', class: 'host', target: 'blob'},
  {file: 'host.lock', class: 'host', target: 'blob'},
  {file: 'staged/ (pages waiting to be shown)', class: 'host', target: 'blob'},
  {
    file: 'models-catalog.json',
    class: 'host',
    target: 'blob',
    note: 'A cache.',
  },
  {file: 'worktrees/', class: 'host', target: 'blob', note: 'Git checkouts.'},
  {
    file: 'Chromium profile (Cookies, Local Storage, …)',
    class: 'host',
    target: 'blob',
    note: "Electron's; the host never reads it.",
  },
];
