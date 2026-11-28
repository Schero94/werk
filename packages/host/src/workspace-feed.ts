import {randomUUID} from 'node:crypto';

import type {Workspace} from '@n8n-loop/protocol/host-api/types';
import {
  diffWorkspace,
  type WorkspaceChanges,
  type WorkspaceCursor,
  type WorkspaceDelta,
  type WorkspaceUpdate,
} from '@n8n-loop/protocol/host-api/workspace-delta';

/** How many changes are kept for windows that fell behind; one further back gets the whole workspace. */
const KEPT = 200;

/**
 * The workspace as windows were last told it, and the changes since: each `changed` pushes only what's different from
 * the push before, and nothing when nothing is.
 */
export class WorkspaceFeed {
  readonly epoch: string;
  private seq = 0;
  private last: Workspace | null = null;
  private kept: WorkspaceDelta[] = [];

  constructor(
    private readonly view: () => Workspace,
    private readonly push: (update: WorkspaceUpdate) => void,
    epoch: string = randomUUID(),
  ) {
    this.epoch = epoch;
  }

  private get cursor(): WorkspaceCursor {
    return {epoch: this.epoch, seq: this.seq};
  }

  /** Tells windows what changed in the workspace since the last push. */
  changed(): void {
    const update = this.advance();
    if (update) this.push(update);
  }

  /** The way from a window's cursor to the workspace as it is now. */
  since(cursor: WorkspaceCursor | null): WorkspaceChanges {
    this.changed();
    const last = this.last as Workspace;

    if (cursor?.epoch === this.epoch) {
      if (cursor.seq === this.seq) return [];
      const from = this.kept.findIndex(d => d.base.seq === cursor.seq);
      if (from >= 0) return this.kept.slice(from);
    }

    return [{kind: 'full', cursor: this.cursor, workspace: last}];
  }

  private advance(): WorkspaceUpdate | null {
    // A copy: the view may share objects with the stores, which change them in place.
    const next = structuredClone(this.view());

    if (!this.last) {
      this.last = next;
      this.seq = 1;

      return {kind: 'full', cursor: this.cursor, workspace: next};
    }

    const diff = diffWorkspace(this.last, next);
    if (!diff) return null;
    const base = this.cursor;
    this.seq += 1;
    const delta: WorkspaceDelta = {
      kind: 'delta',
      base,
      cursor: this.cursor,
      ...diff,
    };

    this.kept.push(delta);
    if (this.kept.length > KEPT) this.kept.splice(0, this.kept.length - KEPT);
    this.last = next;

    return delta;
  }
}
