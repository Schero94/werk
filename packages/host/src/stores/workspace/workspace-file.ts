import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';

import {writeFileAtomic} from '../durable-file';
import {fileVersion} from '../file-version';
import {fromPortable, mapWorktreePaths, toPortable} from '../portable-paths';
import {
  migrateWorkspace,
  type StoredWorkspace,
  WORKSPACE_VERSION,
  workspaceFromDisk,
  workspaceToDisk,
} from './migrations';
import type {WorkspaceData} from './types';

/**
 * workspace.json: projects, thread metadata and what's open, in one file every part of the store reads and writes.
 * Parts read `data` afresh each time, as `refresh` replaces it when another copy of the app saved.
 */
export class WorkspaceFile {
  readonly path: string;
  data: WorkspaceData = {
    version: WORKSPACE_VERSION,
    projects: [],
    threads: [],
    activeProjectId: null,
    activeThreadId: null,
  };

  /** The version of the file this copy last read or wrote. */
  private version = 0;

  /** Called after `refresh` took in another copy's save, to check what's open still exists. */
  onReload: () => void = () => {};

  constructor(
    /** The host's data folder. */
    readonly dataDir: string,
  ) {
    this.path = join(dataDir, 'workspace.json');
  }

  get exists(): boolean {
    return existsSync(this.path);
  }

  /** Reads the file, migrating what an older copy wrote. */
  load(): void {
    const parsed = this.read();
    if (parsed) this.take(parsed, {});
  }

  /**
   * Picks up what another running copy of the app saved, such as a stable build beside the dev server.
   * This copy keeps its own open project and thread while they still exist.
   */
  refresh(): void {
    if (fileVersion(this.path) === this.version) return;
    const parsed = this.read();
    if (!parsed) return;
    const {activeProjectId, activeThreadId, draftWorktreeId, draftPlacement} =
      this.data;

    this.take(parsed, {
      activeProjectId,
      activeThreadId,
      draftWorktreeId,
      draftPlacement,
    });

    this.onReload();
  }

  save(): void {
    const portable = mapWorktreePaths(workspaceToDisk(this.data), p =>
      toPortable(p, this.dataDir),
    );

    // Not indented: it's rewritten whenever a turn starts or ends, and with hundreds of threads indenting doubles the
    // time and size. It still reads as JSON.
    writeFileAtomic(this.path, JSON.stringify(portable));
    this.version = fileVersion(this.path);
  }

  private take(
    parsed: Partial<StoredWorkspace>,
    keep: Partial<WorkspaceData>,
  ): void {
    let stored: StoredWorkspace = {
      ...workspaceToDisk(this.data),
      version: 1,
      ...parsed,
    };

    const old = stored.version < WORKSPACE_VERSION;
    if (old) stored = migrateWorkspace(stored);
    this.data = {...workspaceFromDisk(stored), ...keep};
    if (old) this.save();
  }

  private read(): Partial<StoredWorkspace> | undefined {
    this.version = fileVersion(this.path);

    try {
      const parsed = JSON.parse(
        readFileSync(this.path, 'utf8'),
      ) as Partial<StoredWorkspace>;

      return mapWorktreePaths(parsed, p => fromPortable(p, this.dataDir));
    } catch {
      return undefined;
    }
  }
}
