import {existsSync, realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path';

import type {OtherPlace, ProjectHost} from '@n8n-loop/core';

import type {AppContext} from '../app-context';
import {sandboxMounts, type StoredWorktree} from '../sources';
import {nameOf, placementOf} from './worktree-service';

/** A path with its symlinks resolved, as far up as it exists: a file about to be written needn't exist yet. */
function real(p: string): string {
  if (existsSync(p)) {
    try {
      return realpathSync(p);
    } catch {
      return p;
    }
  }

  const parent = dirname(p);

  return parent === p ? p : join(real(parent), basename(p));
}

const inside = (dir: string, p: string) => {
  const rel = relative(dir, p);

  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

/** One checkout of a project on this computer: its main one (worktree null) or a local worktree. */
interface Place {
  projectId: string;
  worktree: StoredWorktree | null;
  dirs: string[];
}

/**
 * What the agent's project tool reaches for one thread: where a path it worked in belongs, the user's projects, and
 * the move itself, which points the thread and its live sandbox at the new project's folders at once. The session is
 * rebuilt after the turn, so the project's rules, memory and skills apply from the next message.
 */
export function threadProjectHost(
  ctx: AppContext,
  threadId: string,
): ProjectHost {
  const {store} = ctx;

  function here() {
    const t = store.thread(threadId);
    if (!t) throw new Error('Thread not found.');
    const p = store.project(t.projectId);
    if (!p) throw new Error("This thread's project is gone.");

    return {t, p};
  }

  /** Every checkout of every project on this computer, each with its folders symlink-resolved. */
  function places(): Place[] {
    return store.projects.flatMap(p => [
      {
        projectId: p.id,
        worktree: null,
        dirs: sandboxMounts(p.sources).map(m => real(m.path)),
      },
      ...(p.worktrees ?? [])
        .filter(w => placementOf(w) === 'local')
        .map(w => ({
          projectId: p.id,
          worktree: w,
          dirs: sandboxMounts(p.sources, w).map(m => real(m.path)),
        })),
    ]);
  }

  const folders = (projectId: string) =>
    sandboxMounts(store.project(projectId)?.sources ?? []).map(m => m.path);

  return {
    show() {
      const {p} = here();
      const others = store.projects.filter(x => x.id !== p.id);

      return [
        `This thread is in the ${p.name} project: ${folders(p.id).join(', ') || 'no folders'}.`,
        others.length
          ? `The user's other projects:\n${others.map(o => `- ${o.name}: ${folders(o.id).join(', ') || 'no folders'}`).join('\n')}`
          : 'The user has no other projects.',
      ].join('\n');
    },

    plan(to) {
      const {t, p} = here();
      if (t.placement === 'cloud')
        throw new Error(
          "Moving a cloud thread to another project isn't supported. The user can start a thread there instead.",
        );
      const q = to.trim().toLowerCase();
      const target =
        store.projects.find(x => x.id === to) ??
        store.projects.find(x => x.name.toLowerCase() === q);

      if (!target)
        throw new Error(
          `No project is called "${to}". There are: ${store.projects.map(x => x.name).join(', ')}.`,
        );

      if (target.id === p.id)
        throw new Error(`This thread is already in ${p.name}.`);
      const dirs = folders(target.id);

      if (dirs.length === 0)
        throw new Error(
          `${target.name} has no folders on this computer to work in.`,
        );

      return {
        projectId: target.id,
        from: p.name,
        to: target.name,
        folders: dirs,
      };
    },

    async apply(proposal) {
      const {t, p: from} = here();
      const target = store.project(proposal.projectId);
      if (!target) throw new Error(`The ${proposal.to} project is gone.`);
      const mounts = sandboxMounts(target.sources);
      const before = t.worktreeId;
      store.setThreadProject(threadId, target.id);

      try {
        ctx.threads.retarget(threadId, mounts, {unrelated: true});
      } catch (err) {
        store.setThreadProject(threadId, from.id);
        store.setThreadsWorktree([threadId], before);
        throw new Error(`Couldn't move this thread: ${(err as Error).message}`);
      }

      // Rebuilt once the turn ends, with the new project's rules, memory and skills.
      ctx.threads.invalidate(threadId);

      // The open thread follows its project, or the sidebar would close it.
      if (store.activeThreadId === threadId) ctx.activate(target.id, threadId);
      else {
        ctx.broadcastWorkspace();
        ctx.broadcastSession();
      }

      return [
        `This thread is now in the ${target.name} project. Its folders: ${mounts.map(m => `${m.name} → ${m.path}`).join(', ')}.`,
        `Every path and command from here on is in these folders. ${target.name}'s rules, memory and skills apply from the user's next message. Paths into ${from.name} work as any folder outside the workspace does.`,
      ].join('\n');
    },

    placeOf(raw): OtherPlace | undefined {
      const t = store.thread(threadId);
      if (!t || t.placement === 'cloud') return undefined;
      const expanded =
        raw === '~' ? homedir() : raw.replace(/^~\//, `${homedir()}/`);
      // Workspace-relative paths are where the thread already works.
      if (!isAbsolute(expanded)) return undefined;
      const path = real(resolve(expanded));
      const all = places();
      const mine = all.find(
        x =>
          x.projectId === t.projectId &&
          (x.worktree?.id ?? null) === (t.worktreeId ?? null),
      );

      // The deepest folder holding the path decides, so a worktree kept inside its repository counts as itself.
      let best: {place: Place; depth: number} | undefined;

      for (const place of all)
        for (const dir of place.dirs)
          if (inside(dir, path) && (!best || dir.length > best.depth))
            best = {place, depth: dir.length};

      if (!best || best.place === mine) return undefined;
      const herePlace = t.worktreeId
        ? nameOf(mine?.worktree ?? {repos: []})
        : 'your main checkout';

      if (best.place.projectId === t.projectId) {
        const w = best.place.worktree;

        return {
          kind: 'worktree',
          path: raw,
          name: w ? `the ${nameOf(w)} worktree` : 'the main checkout',
          to: w ? nameOf(w) : 'main',
          here: t.worktreeId ? `the ${herePlace} worktree` : herePlace,
        };
      }

      // A project nested inside this thread's own folders is still this thread's work.
      if (mine?.dirs.some(d => inside(d, path))) return undefined;
      const p = store.project(best.place.projectId);
      const current = store.project(t.projectId);
      if (!p || !current) return undefined;

      return {
        kind: 'project',
        path: raw,
        name: p.name,
        here: `the ${current.name} project`,
      };
    },
  };
}
