import {
  type CloudOrigin,
  type CloudProvider,
  type CloudRepo,
  CloudSandbox,
  daytona,
} from '@rokura/sandbox';

import type {HostEnv} from './env';
import {git} from './git';
import type {SettingsStore} from './stores/settings-store';
import type {StoredProject, WorkspaceStore} from './stores/workspace-store';
import {repoKey} from './thread-repos';
import type {LiveRepo} from './turn-history';

/** The branch a cloud thread works on in each of its repositories. */
export const cloudBranch = (threadId: string) =>
  `rokura/${threadId.slice(0, 8)}`;

/**
 * Cloud threads' sandboxes: one box per thread, made on its first command and kept (by id, with the thread) until the
 * thread is deleted. The provider comes from settings (Daytona) unless the host was given one.
 */
export class CloudThreads {
  private readonly boxes = new Map<string, CloudSandbox>();
  private providerKey: string | undefined;
  private cached: CloudProvider | undefined;

  constructor(
    private readonly settings: SettingsStore,
    private readonly store: WorkspaceStore,
    private readonly env: HostEnv,
    private readonly onProgress?: (threadId: string, message: string) => void,
  ) {}

  /** Whether threads can run in the cloud here: a provider was given, or Daytona is set up in settings. */
  get available(): boolean {
    return Boolean(this.env.cloudProvider || this.settings.daytona);
  }

  /** The provider, made again when the settings behind it change; open sandboxes are dropped with the old one. */
  provider(): CloudProvider {
    if (this.env.cloudProvider) return this.env.cloudProvider;
    const conn = this.settings.daytona;
    if (!conn)
      throw new Error(
        'Cloud sandboxes need a Daytona API key. Add one in Settings.',
      );
    const key = `${conn.apiKey}\n${conn.apiUrl ?? ''}`;

    if (key !== this.providerKey || !this.cached) {
      this.providerKey = key;
      this.cached = daytona({apiKey: conn.apiKey, apiUrl: conn.apiUrl});
      this.boxes.clear();
    }

    return this.cached;
  }

  /** The thread's sandbox; for a blank thread (null), one that's never started, so the runtime can be checked. */
  sandbox(projectId: string, threadId: string | null): CloudSandbox {
    const provider = this.provider();
    const key = threadId ?? `draft:${projectId}`;
    const known = this.boxes.get(key);
    if (known) return known;
    const project = this.store.project(projectId);
    if (!project) throw new Error('Project not found.');
    const repos = cloudRepos(project);
    if (repos.length === 0)
      throw new Error(
        'Cloud threads need a git repository with a remote. Add a folder that has one, or a repository URL.',
      );

    const meta = threadId ? this.store.thread(threadId) : undefined;
    const box = new CloudSandbox({
      provider,
      repos,
      branch: cloudBranch(threadId ?? 'draft'),
      boxId: meta?.cloudBoxId,
      gitToken: this.settings.daytona?.gitToken,
      labels: {app: 'rokura', ...(threadId && {thread: threadId})},
      ...(threadId && {
        onBox: id => this.store.updateThread(threadId, {cloudBoxId: id}),
        onProgress: message => this.onProgress?.(threadId, message),
      }),
    });

    if (threadId) this.boxes.set(key, box);

    return box;
  }

  /** The repositories a cloud thread works in, with git run inside its box. */
  async repos(projectId: string, threadId: string): Promise<LiveRepo[]> {
    const box = this.sandbox(projectId, threadId);
    // Nothing to snapshot until the thread has used its box.
    if (!this.store.thread(threadId)?.cloudBoxId) return [];

    return Promise.all(
      box.mounts.map(async m => ({
        ...(await repoKey(m.path, box.git)),
        dir: m.path,
        host: box.git,
      })),
    );
  }

  /** Stops every open box; they're woken again on their thread's next command. */
  async stopAll(): Promise<void> {
    await Promise.allSettled([...this.boxes.values()].map(b => b.stop()));
  }

  /** Deletes a thread's box and everything in it. */
  async destroy(threadId: string, boxId: string | undefined): Promise<void> {
    const box = this.boxes.get(threadId);
    this.boxes.delete(threadId);
    if (box) return box.destroy();
    if (boxId) await this.provider().delete(boxId);
  }
}

/**
 * Where each of a project's repositories is cloned from: a folder's `origin` remote (looked up when the box is set
 * up, at the branch the folder is on when the remote has it), or a repository source's URL.
 */
export function cloudRepos(project: StoredProject): CloudRepo[] {
  return project.sources.flatMap((s): CloudRepo[] => {
    if (s.kind === 'repo')
      return [
        {
          name: s.name,
          origin: async () => ({url: s.url, ...(s.branch && {ref: s.branch})}),
        },
      ];

    return [{name: s.name, origin: () => folderOrigin(s.path)}];
  });
}

async function folderOrigin(dir: string): Promise<CloudOrigin> {
  const run = (args: string[]) =>
    git(dir, args).then(
      out => out.trim(),
      () => '',
    );

  const url = await run(['remote', 'get-url', 'origin']);
  if (!url)
    throw new Error(
      `${dir} has no "origin" remote, so a cloud sandbox can't clone it.`,
    );
  const branch = await run(['rev-parse', '--abbrev-ref', 'HEAD']);
  const onRemote =
    branch &&
    branch !== 'HEAD' &&
    (await run(['ls-remote', '--heads', 'origin', branch]));

  return {url, ...(onRemote && {ref: branch})};
}
