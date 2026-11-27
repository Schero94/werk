import {APP_TOOLS, type AppProposal} from '@n8n-loop/protocol';
import {z} from 'zod';

import type {
  NoteCall,
  NoteSource,
} from '../../../intelligence/context/notes.ts';
import {errorMessage} from '../../../shared/errors.ts';
import {
  EDIT_FILE,
  MULTI_EDIT,
  RUN_COMMAND,
  WRITE_FILE,
} from '../../../shared/tool-names.ts';
import {chainParts} from '../../policy/approval-policy.ts';
import {appActionTool} from '../tools/action-tool.ts';
import {fail, ok} from '../tools/define-tool.ts';

type Proposal = Extract<AppProposal, {domain: 'project'}>;

/** What a move or project creation would be, worked out by the host before the user is asked. */
export type ProjectPlan = Omit<Proposal, 'domain' | 'reason'>;

/** What the agent asks `loop_project` to plan. */
export type ProjectPlanInput =
  | {action: 'move'; to: string}
  | {
      action: 'create';
      name?: string;
      dirs?: string[];
      repos?: Array<{url: string; branch?: string}>;
      move?: boolean;
    };

/**
 * Where a path the agent worked in belongs, when it isn't where this thread works: another of the user's projects,
 * or another checkout (a worktree, or the main one) of this thread's own project.
 */
export type OtherPlace =
  | {kind: 'project'; path: string; name: string; here: string}
  | {
      kind: 'worktree';
      path: string;
      /** The place as the user knows it, e.g. a worktree's name or "your main checkout". */
      name: string;
      /** What loop_worktree's switch takes to go there. */
      to: string;
      here: string;
    };

/** Where the host keeps projects; the tool reads, creates, and moves the thread only through it. */
export interface ProjectHost {
  /** The project this thread is in and the user's other projects, as text for the agent. */
  show(): string;
  /** The move or project creation a call would make; throws, saying why, when it can't be made. */
  plan(input: ProjectPlanInput): ProjectPlan;
  /** Applies the move or project creation the user approved, mid-turn; returns what the agent should know after. */
  apply(proposal: Proposal): Promise<string>;
  /**
   * Where `path` (a workspace path, absolute or starting with ~) belongs, when it's another project or another
   * checkout of this one; undefined when it's where the thread works, or in no project the user has.
   */
  placeOf(path: string): OtherPlace | undefined;
}

const Input = z.object({
  action: z.enum(['show', 'move', 'create']),
  to: z
    .string()
    .optional()
    .describe('move: the project to move this thread to, by name.'),
  name: z
    .string()
    .max(200)
    .optional()
    .describe(
      'create: the new project name; defaults to the first folder or repository name.',
    ),
  dirs: z
    .array(z.string().max(4096))
    .max(50)
    .optional()
    .describe(
      'create: one or more absolute local folder paths (or ~ paths) for the new project. Not allowed in cloud-only mode.',
    ),
  repos: z
    .array(
      z.object({
        url: z
          .string()
          .max(2048)
          .describe('An https or ssh git repository URL.'),
        branch: z
          .string()
          .max(255)
          .optional()
          .describe('Optional branch name.'),
      }),
    )
    .max(50)
    .optional()
    .describe(
      'create: one or more git repository URLs for the new project (required in cloud-only mode).',
    ),
  move: z
    .boolean()
    .optional()
    .describe(
      'create: also move this thread into the new project once created (default false; the user can choose on the card).',
    ),
  reason: z
    .string()
    .max(500)
    .optional()
    .describe(
      "move, create: one sentence for the user on why, e.g. 'The files you asked me to change are in rokura.'",
    ),
});

const DESCRIPTION = `Shows the user's projects, moves this thread to another project, or registers a new project in n8n Loop.
- show: the project this thread is in, and the user's other projects with their folders or repositories. Runs right away.
- move: moves this thread to another project's main checkout. Shown to the user as a card; you get the outcome once they answer.
- create: registers a new project from one or more local folders (dirs) or git repositories (repos), optionally moving this thread into it. Shown to the user as a card where they can review the name and choose whether to add it or also move this thread there; you get the outcome once they answer.
After a move (or create with move), the new project's folders are the workspace right away; its rules, memory and skills apply from the user's next message. Your access stays as it is: paths into the old project work as any folder outside the workspace does.`;

export function projectAppTool(host: ProjectHost) {
  return appActionTool({
    domain: 'project',
    needs: {move: ['to']},
    description: DESCRIPTION,
    schema: Input,
    propose(input) {
      if (input.action === 'show') return null;

      const plan =
        input.action === 'create'
          ? host.plan({
              action: 'create',
              ...(input.name !== undefined && {name: input.name}),
              ...(input.dirs !== undefined && {dirs: input.dirs}),
              ...(input.repos !== undefined && {repos: input.repos}),
              ...(input.move !== undefined && {move: input.move}),
            })
          : host.plan({action: 'move', to: input.to!});

      return {
        domain: 'project',
        ...plan,
        ...(input.reason && {reason: input.reason}),
      };
    },
    revise(proposed, revised) {
      if (proposed.action !== 'create') return proposed;
      const to = revised.to.trim() || proposed.to;
      const move = proposed.canMove ? Boolean(revised.move) : false;

      return {
        ...proposed,
        to,
        move,
      };
    },
    async run(_input, approved) {
      if (!approved) return ok(host.show(), 'Checked projects');

      try {
        const text = await host.apply(approved.proposal);
        const p = approved.proposal;
        const summary =
          p.action === 'create'
            ? p.move
              ? `Added ${p.to} and moved there`
              : `Added project ${p.to}`
            : `Moved to ${p.to}`;

        return ok(text, summary);
      } catch (err) {
        return fail(errorMessage(err));
      }
    },
  });
}

/** `cd <dir>` and `git -C <dir>` in a command: where it works, as far as the text says without running it. */
const CD = /^cd\s+(\S+)/;
const GIT_C = /^git\s+-C\s+(\S+)/;

const unquote = (s: string) => s.replace(/^(['"])(.*)\1$/, '$2');

/**
 * The paths a step's calls wrote to or ran commands in. Reads are left out: looking at another project's code is
 * common and says nothing about where the work belongs. Best effort for commands: `$(…)` and variables get past it.
 */
export function placesWorked(calls: readonly NoteCall[]): string[] {
  const out: string[] = [];

  for (const {tool, input} of calls) {
    const i = (input && typeof input === 'object' ? input : {}) as Record<
      string,
      unknown
    >;

    if (
      (tool === WRITE_FILE || tool === EDIT_FILE || tool === MULTI_EDIT) &&
      typeof i.path === 'string'
    )
      out.push(i.path);

    if (tool !== RUN_COMMAND) continue;
    if (typeof i.cwd === 'string' && i.cwd) out.push(i.cwd);
    if (typeof i.command !== 'string') continue;

    for (const part of chainParts(i.command.slice(0, 2000))) {
      const dir = CD.exec(part)?.[1] ?? GIT_C.exec(part)?.[1];
      // Relative ones are inside wherever the command already is.
      if (dir && /^(['"]?)(\/|~\/|~$)/.test(dir)) out.push(unquote(dir));
    }
  }

  return out;
}

/**
 * Tells the agent, once in a thread, that it worked in another project or another checkout of this one, so it offers
 * the user the move. Once told, never again in the thread: the user decides once, and asks if they change their mind.
 */
export function otherPlaceNotes(
  host: Pick<ProjectHost, 'placeOf'>,
): NoteSource {
  return {
    id: 'other-place',
    at: ['step'],
    check({calls, last}) {
      if (last !== undefined || !calls?.length) return undefined;
      let place: OtherPlace | undefined;

      for (const p of placesWorked(calls)) {
        place = host.placeOf(p);
        if (place) break;
      }

      if (!place) return undefined;
      const how =
        place.kind === 'project'
          ? `call ${APP_TOOLS.project} through call_tool (namespace loop) with action "move" and to "${place.name}"`
          : `call ${APP_TOOLS.worktree} through call_tool (namespace loop) with action "switch" and to "${place.to}"`;

      return {
        key: place.kind,
        text: `You just worked in ${place.path}, which is in ${place.kind === 'project' ? `the user's ${place.name} project` : `${place.name} of this project`}, but this thread works in ${place.here}. Offer the user to move this thread there, once: ${how}, with a one-sentence reason. The user answers on a card. If they move, carry on there. If they decline, carry on with the task here exactly as before, with the same access, and don't offer again; move later only if the user asks for it.`,
      };
    },
  };
}
