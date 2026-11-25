import {randomUUID} from 'node:crypto';
import {basename} from 'node:path';

import type {WorktreeHost} from '@n8n-loop/core';

import type {AppContext} from '../app-context';
import {gitRoots} from '../git/branch-sync';
import {localRepos} from '../git/git';
import {sandboxMounts, type StoredWorktree} from '../sources';
import type {StoredProject} from '../stores/workspace-store';
import {requireRoots} from './place-machine';
import {nameOf, placementOf, worktreePlaces} from './worktree-service';
import * as wt from './worktrees';

/** A place's git checkouts, each with the repository it is a copy of. */
async function placeCheckouts(
  p: StoredProject,
  w: StoredWorktree | undefined,
): Promise<{repoRoot: string; path: string}[]> {
  if (w) return w.repos.map(r => ({repoRoot: r.repoRoot, path: r.path}));

  return (await gitRoots(p)).map(r => ({repoRoot: r, path: r}));
}

/** Uncommitted files in a place, prefixed with their repository's name when there are several. */
async function placeChanges(
  checkouts: {repoRoot: string; path: string}[],
): Promise<string[]> {
  const out: string[] = [];

  for (const c of checkouts) {
    const lines = await localRepos.changedFiles(c.path).catch(() => []);

    for (const l of lines) {
      const file = l.slice(3).replace(/^.* -> /, '');
      out.push(checkouts.length > 1 ? `${basename(c.repoRoot)}/${file}` : file);
    }
  }

  return out;
}

const localWorktrees = (p: StoredProject) =>
  (p.worktrees ?? []).filter(w => placementOf(w) === 'local');

/**
 * What the agent's worktree tool reaches for one thread: it plans a move for the card, and once the user approves,
 * makes the worktree, brings the changes along if they said so, and moves the thread and its live sandbox at once,
 * so the rest of the turn already works there.
 */
export function threadWorktreeHost(
  ctx: AppContext,
  threadId: string,
): WorktreeHost {
  const {store} = ctx;
  const {project, worktree, machineFor, exclusive, changed} =
    worktreePlaces(ctx);

  function here() {
    const t = store.thread(threadId);
    if (!t) throw new Error('Thread not found.');
    if (t.placement === 'cloud')
      throw new Error(
        "Moving a cloud thread into a worktree isn't supported yet. The user can start a thread in one from the workspace bar.",
      );
    const p = project(t.projectId);
    const w = t.worktreeId ? worktree(p, t.worktreeId) : undefined;

    return {t, p, w, label: w ? nameOf(w) : 'your main checkout'};
  }

  return {
    async show() {
      const {p, w, label} = here();
      const checkouts = await placeCheckouts(p, w);
      const branch = checkouts[0]
        ? await localRepos.currentBranch(checkouts[0].path)
        : null;

      const others = localWorktrees(p).filter(x => x.id !== w?.id);
      const changes = await placeChanges(checkouts);

      return [
        `This thread works in ${label}${branch ? `, on ${branch}` : ''}: ${sandboxMounts(
          p.sources,
          w,
        )
          .map(m => m.path)
          .join(', ')}.`,
        `${changes.length} uncommitted file${changes.length === 1 ? '' : 's'} there.`,
        others.length || w
          ? `Other places: ${[
              ...(w ? ['main (the main checkout)'] : []),
              ...others.map(o => `${nameOf(o)} (${o.repos[0]?.branch})`),
            ].join(', ')}.`
          : 'The project has no other worktrees.',
      ].join('\n');
    },

    async plan(input) {
      const {p, w, label} = here();
      const checkouts = await placeCheckouts(p, w);
      if (checkouts.length === 0)
        throw new Error("None of this project's folders is a git repository.");
      const first = checkouts[0]!.path;
      const changes = await placeChanges(checkouts);

      if (input.action === 'create') {
        const g = localRepos;
        const branch =
          input.branch?.trim() || `rokura/${randomUUID().slice(0, 8)}`;

        if (input.existing) {
          const known =
            (await g.branchExists(first, branch)) ||
            (await g.remoteBranchExists(first, branch));

          if (!known) throw new Error(`There's no branch called ${branch}.`);
        } else if (await g.branchExists(first, branch)) {
          throw new Error(
            `There's a branch called ${branch} already. Pass existing: true to open it, or pick another name.`,
          );
        }

        if (
          input.from &&
          !(await g.branchExists(first, input.from)) &&
          !(await g.remoteBranchExists(first, input.from))
        )
          throw new Error(`There's no branch called ${input.from}.`);

        // A checkout not on a branch (detached) starts from the default one; the card says which.
        const base = input.existing
          ? null
          : (input.from ??
            (await g.currentBranch(first)) ??
            (await g.defaultBranch(first)));

        return {
          action: 'create',
          branch,
          base,
          ...(input.existing && {existing: true}),
          from: label,
          to: `a new worktree on ${branch}`,
          changes,
        };
      }

      const q = input.to.trim().toLowerCase();
      const toMain = ['main', 'local', 'main checkout'].includes(q);
      const target = toMain
        ? undefined
        : localWorktrees(p).find(
            x =>
              x.id === input.to ||
              x.name?.toLowerCase() === q ||
              x.repos.some(r => r.branch.toLowerCase() === q),
          );

      if (!toMain && !target) {
        const names = localWorktrees(p).map(nameOf);
        throw new Error(
          `No worktree matches "${input.to}". ${names.length ? `There are: ${names.join(', ')}, and main.` : 'The project has none; use create.'}`,
        );
      }

      if ((target?.id ?? null) === (w?.id ?? null))
        throw new Error(`This thread already works in ${label}.`);
      const branch = target
        ? (target.repos[0]?.branch ?? '')
        : ((await localRepos.currentBranch((await gitRoots(p))[0] ?? first)) ??
          'detached HEAD');

      return {
        action: 'switch',
        branch,
        base: null,
        worktreeId: target?.id ?? null,
        from: label,
        to: target ? nameOf(target) : 'your main checkout',
        changes,
      };
    },

    apply(proposal) {
      const {t} = here();

      return exclusive(t.projectId, 'local', async () => {
        const {p: proj, w: fromW, label} = here();
        const m = machineFor(proj.id, 'local');
        let target: StoredWorktree | undefined;

        if (proposal.action === 'create') {
          const roots = await requireRoots(m);
          const id = randomUUID();
          const repos = proposal.existing
            ? await wt.existingBranchWorktrees(
                roots,
                m.dirFor(id),
                proposal.branch,
                m.g,
                m.copy,
              )
            : await wt.createWorktrees(
                roots,
                m.dirFor(id),
                proposal.branch,
                proposal.base ?? undefined,
                m.g,
                m.copy,
              );

          store.addWorktree(proj.id, {id, createdAt: Date.now(), repos});
          target = worktree(project(proj.id), id);
        } else if (proposal.worktreeId) {
          target = worktree(proj, proposal.worktreeId);
        }

        const where = target ? nameOf(target) : 'your main checkout';
        const notes: string[] = [];

        if (proposal.carry) {
          const from = await placeCheckouts(proj, fromW);
          const to = await placeCheckouts(proj, target);

          for (const c of from) {
            const dest = to.find(d => d.repoRoot === c.repoRoot);
            if (!dest) continue;
            const sha = await m.g.stash(
              c.path,
              `n8n Loop: brought to ${where}`,
            );

            if (!sha) continue;
            if (await m.g.stashApply(dest.path, sha))
              await m.g.stashDrop(c.path, sha);
            else
              notes.push(
                `The uncommitted changes from ${basename(c.repoRoot)} conflicted there, so they are kept in the stash list (git stash list) and nothing was lost.`,
              );
          }

          if (notes.length === 0)
            notes.push(
              `The uncommitted changes came along; ${label} has none now.`,
            );
        } else if (proposal.changes.length) {
          notes.push(
            `${proposal.changes.length} uncommitted file${proposal.changes.length === 1 ? '' : 's'} stayed in ${label}, as the user chose; they are not in the new folder.`,
          );
        }

        const mounts = sandboxMounts(proj.sources, target);
        store.setThreadsWorktree([threadId], target?.id ?? null);

        try {
          ctx.threads.retarget(threadId, mounts);
        } catch (err) {
          store.setThreadsWorktree([threadId], fromW?.id ?? null);
          changed([threadId]);
          throw new Error(
            `Couldn't move this thread: ${(err as Error).message}${target && proposal.action === 'create' ? ` The worktree was made and kept at ${target.repos.map(r => r.path).join(', ')}.` : ''}`,
          );
        }

        changed([threadId]);
        const branch = target?.repos[0]?.branch ?? proposal.branch;

        return [
          `This thread now works in ${where}, on ${branch}${proposal.action === 'create' && proposal.base ? `, started from ${proposal.base}` : ''}. Its folders: ${mounts.map(x => `${x.name} → ${x.path}`).join(', ')}.`,
          ...notes,
          `Every path and command from here on is in this folder. Paths into ${label} are refused now; use the ones above. Background commands already running stay where they started.`,
        ].join('\n');
      });
    },
  };
}
