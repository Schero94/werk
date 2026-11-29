import {existsSync, realpathSync, statSync} from 'node:fs';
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
import type {SourceInput} from '@n8n-loop/protocol/host-api/inputs';

import type {AppContext} from '../app-context';
import {refreshRepoIdentities, repoIdentity} from '../git/repo-identity';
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

const REPO_URL_RE = /^(https?:\/\/|ssh:\/\/|[\w.-]+@[\w.-]+:)\S+$/;

function expandHome(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '~') return homedir();
  if (trimmed.startsWith('~/')) return join(homedir(), trimmed.slice(2));

  return trimmed;
}

function defaultRepoName(url: string): string {
  return (
    url
      .trim()
      .replace(/\/+$/, '')
      .replace(/\.git$/, '')
      .split(/[/:]/)
      .pop()
      ?.replace(/[^\w.-]/g, '') || 'repo'
  );
}

/**
 * What the agent's project tool reaches for one thread: where a path it worked in belongs, the user's projects,
 * registering new projects, and moving the thread (pointing the thread and its live sandbox at the new project's
 * folders at once). The session is rebuilt after the turn, so the project's rules, memory and skills apply from the
 * next message.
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

  const folders = (
    projectId: string,
    placement: 'local' | 'cloud' = 'local',
  ) => {
    const p = store.project(projectId);
    if (!p) return [];

    if (placement === 'cloud') {
      if (
        !p.cloud &&
        !(ctx.env.cloudOnly && p.sources.some(s => s.kind === 'repo'))
      )
        return [];

      return p.sources.map(s => s.name);
    }

    return sandboxMounts(p.sources).map(m => m.path);
  };

  const sourceList = (projectId: string) => {
    const sources = store.project(projectId)?.sources ?? [];
    const list = sources.map(s => (s.kind === 'folder' ? s.path : s.url));

    return list.join(', ') || 'no folders';
  };

  function moveThreadTo(
    from: {id: string; name: string},
    target: {
      id: string;
      name: string;
      sources: Parameters<typeof sandboxMounts>[0];
    },
    beforeWorktreeId: string | null,
    placement: 'local' | 'cloud' = 'local',
  ): string {
    store.setThreadProject(threadId, target.id);

    if (placement === 'cloud') {
      // Each project has its own cloud machine, so rebuild the session on the new project's box for the next turn.
      ctx.threads.invalidate(threadId);

      if (store.activeThreadId === threadId) ctx.activate(target.id, threadId);
      else {
        ctx.broadcastWorkspace();
        ctx.broadcastSession();
      }

      const repos = folders(target.id, 'cloud');

      return [
        `This thread is now in the ${target.name} project (${repos.join(', ')}).`,
        `${target.name}'s cloud machine, rules, memory and skills apply from the user's next message.`,
      ].join('\n');
    }

    const mounts = sandboxMounts(target.sources);

    try {
      ctx.threads.retarget(threadId, mounts, {unrelated: true});
    } catch (err) {
      store.setThreadProject(threadId, from.id);
      store.setThreadsWorktree([threadId], beforeWorktreeId);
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
  }

  return {
    show() {
      const {t, p} = here();
      const others = store.projects.filter(x => x.id !== p.id);
      const describe = (id: string) =>
        t.placement === 'cloud'
          ? folders(id, 'cloud').join(', ') || sourceList(id)
          : sourceList(id);

      return [
        `This thread is in the ${p.name} project: ${describe(p.id)}.`,
        others.length
          ? `The user's other projects:\n${others.map(o => `- ${o.name}: ${describe(o.id)}`).join('\n')}`
          : 'The user has no other projects.',
      ].join('\n');
    },

    plan(input) {
      const {t, p} = here();

      if (input.action === 'move') {
        const q = input.to.trim().toLowerCase();
        const target =
          store.projects.find(x => x.id === input.to) ??
          store.projects.find(x => x.name.toLowerCase() === q);

        if (!target)
          throw new Error(
            `No project is called "${input.to}". There are: ${store.projects.map(x => x.name).join(', ')}.`,
          );

        if (target.id === p.id)
          throw new Error(`This thread is already in ${p.name}.`);
        const dirs = folders(target.id, t.placement);

        if (dirs.length === 0)
          throw new Error(
            t.placement === 'cloud'
              ? `${target.name} has no cloud repositories set up.`
              : `${target.name} has no folders on this computer to work in.`,
          );

        return {
          action: 'move',
          projectId: target.id,
          from: p.name,
          to: target.name,
          folders: dirs,
        };
      }

      // action === 'create'
      const cloudOnly = Boolean(ctx.env?.cloudOnly);
      const rawDirs = (input.dirs ?? []).map(d => d.trim()).filter(Boolean);
      const rawRepos = (input.repos ?? [])
        .map(r => ({
          url: r.url.trim(),
          ...(r.branch?.trim() ? {branch: r.branch.trim()} : {}),
        }))
        .filter(r => r.url);

      if (rawDirs.length === 0 && rawRepos.length === 0)
        throw new Error(
          cloudOnly
            ? 'create needs at least one repository URL in repos.'
            : 'create needs at least one folder in dirs or repository URL in repos.',
        );

      if (cloudOnly && rawDirs.length > 0)
        throw new Error(
          'This host runs every thread in the cloud, so projects are git repositories (repos), not local folders (dirs).',
        );

      const resolvedDirs: string[] = [];
      const seenDirs = new Set<string>();

      for (const raw of rawDirs) {
        const expanded = expandHome(raw);
        if (!isAbsolute(expanded))
          throw new Error(`Folder path must be absolute: "${raw}".`);
        const abs = resolve(expanded);
        if (!existsSync(abs))
          throw new Error(`Folder does not exist: "${abs}".`);
        let isDir = false;

        try {
          isDir = statSync(abs).isDirectory();
        } catch {
          isDir = false;
        }

        if (!isDir) throw new Error(`Path is not a directory: "${abs}".`);
        const canonical = real(abs);

        if (!seenDirs.has(canonical)) {
          seenDirs.add(canonical);
          resolvedDirs.push(abs);
        }
      }

      const validatedRepos: Array<{url: string; branch?: string}> = [];
      const seenRepos = new Set<string>();

      for (const repo of rawRepos) {
        if (!REPO_URL_RE.test(repo.url))
          throw new Error(
            `Repository URL must be an https or ssh URL: "${repo.url}".`,
          );
        const key = repo.url
          .replace(/\/+$/, '')
          .replace(/\.git$/, '')
          .toLowerCase();

        if (!seenRepos.has(key)) {
          seenRepos.add(key);
          validatedRepos.push(repo);
        }
      }

      // Check if a project with the exact same local folder already exists (single-folder common case).
      if (resolvedDirs.length === 1 && validatedRepos.length === 0) {
        const canonical = real(resolvedDirs[0]!);
        const existing = store.projects.find(
          proj =>
            proj.sources.length === 1 &&
            proj.sources[0]?.kind === 'folder' &&
            real(proj.sources[0].path) === canonical,
        );

        if (existing)
          throw new Error(
            `A project for "${resolvedDirs[0]}" already exists: "${existing.name}". Use action "move" with to: "${existing.name}" instead.`,
          );
      }

      const defaultName =
        (resolvedDirs[0] ? basename(resolvedDirs[0]) : undefined) ||
        (validatedRepos[0]
          ? defaultRepoName(validatedRepos[0].url)
          : undefined) ||
        'Untitled';

      const name = input.name?.trim() || defaultName;

      const canMove = t.placement !== 'cloud' && resolvedDirs.length > 0;
      const move = canMove ? Boolean(input.move) : false;

      return {
        action: 'create',
        from: p.name,
        to: name,
        folders: resolvedDirs,
        ...(validatedRepos.length > 0 && {repos: validatedRepos}),
        move,
        canMove,
      };
    },

    async apply(proposal) {
      const {t, p: from} = here();

      if (proposal.action === 'create') {
        const sources: SourceInput[] = [
          ...proposal.folders.map(
            dir => ({kind: 'folder', path: dir}) as const,
          ),
          ...(proposal.repos ?? []).map(
            r =>
              ({
                kind: 'repo',
                url: r.url,
                ...(r.branch !== undefined ? {branch: r.branch} : {}),
              }) as const,
          ),
        ];

        if (sources.length === 0)
          throw new Error('A project needs at least one folder or repository.');
        if (ctx.env?.cloudOnly && sources.some(s => s.kind === 'folder'))
          throw new Error(
            'This host runs every thread in the cloud, so projects are git repositories, not folders.',
          );

        // If the single folder is a checkout of an unbound account project, bind it instead of duplicating.
        let project = undefined as ReturnType<typeof store.project>;

        if (sources.length === 1 && sources[0]?.kind === 'folder') {
          const remote = (
            await repoIdentity(sources[0].path).catch(() => undefined)
          )?.remote;

          const unbound = remote ? store.unboundFolder(remote) : undefined;

          if (unbound) {
            store.bindFolder(
              unbound.projectId,
              unbound.sourceId,
              sources[0].path,
            );

            ctx.threads.invalidateAll?.(unbound.projectId);
            project = store.project(unbound.projectId);
          }
        }

        if (!project) {
          project = store.createProject({
            name: proposal.to,
            sources,
          });

          void refreshRepoIdentities(store, project.id).catch(err =>
            console.error('Repo identity refresh failed:', err),
          );
        }

        const shouldMove =
          Boolean(proposal.move) &&
          t.placement !== 'cloud' &&
          sandboxMounts(project.sources).length > 0;

        if (shouldMove) {
          const moved = moveThreadTo(from, project, t.worktreeId);

          return `Added the ${project.name} project.\n${moved}`;
        }

        ctx.broadcastWorkspace();

        const locs = project.sources
          .map(s => (s.kind === 'folder' ? s.path : s.url))
          .join(', ');

        return `Added the ${project.name} project (${locs}). This thread stays in ${from.name}.`;
      }

      const target = proposal.projectId
        ? store.project(proposal.projectId)
        : undefined;

      if (!target) throw new Error(`The ${proposal.to} project is gone.`);

      return moveThreadTo(from, target, t.worktreeId, t.placement);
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
