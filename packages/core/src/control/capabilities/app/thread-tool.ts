import type {AppProposal} from '@n8n-loop/protocol';
import {z} from 'zod';

import {fail, ok} from '../tools/define-tool.ts';
import {appTool} from './app-tool.ts';

type Proposal = Extract<AppProposal, {domain: 'thread'}>;

/** What a new thread would be, worked out by the host before the user is asked. */
export type ThreadPlan = Omit<Proposal, 'domain' | 'reason'>;

/** Where the host keeps threads; the tool starts and reads other threads only through it. */
export interface ThreadStarterHost {
  /** The thread a call would start; throws, saying why, when it can't. */
  plan(input: {title: string; prompt: string; project?: string}): ThreadPlan;
  /** Starts the thread the user approved, without opening it; returns what the agent should know after. */
  start(proposal: Proposal): string;
  /** How a thread this one started is doing, or all of them when `threadId` is absent, as text for the agent. */
  check(threadId?: string): string;
}

const Input = z.object({
  action: z.enum(['start', 'check']),
  title: z
    .string()
    .max(200)
    .optional()
    .describe(
      "start: a short title for the sidebar, e.g. 'Fix flaky login test'.",
    ),
  prompt: z
    .string()
    .max(20_000)
    .optional()
    .describe(
      "start: the new thread's first message. It starts from nothing and can't see this conversation, so brief it fully: the goal, what you already know, where to start, and what done looks like.",
    ),
  project: z
    .string()
    .optional()
    .describe(
      "start: the project to run it in, by name; this thread's project when absent. The user can change it on the card.",
    ),
  thread: z
    .string()
    .optional()
    .describe(
      'check: the id of a thread you started; every thread this one started when absent.',
    ),
  reason: z
    .string()
    .max(500)
    .optional()
    .describe(
      "start: one sentence for the user on why it's worth its own thread.",
    ),
});

const DESCRIPTION = `Starts a new thread that works on its own, alongside this one, as if the user had sent it a first message; and checks on the threads this one started.
- start: proposes a new thread with title and prompt. The user approves it on a card, and may pick another project or worktree for it there, unless they chose to start threads without asking; you get the outcome once they answer. The new thread runs in the background, shows in the sidebar like any thread, and can do everything a thread can, including asking the user. It doesn't report back here.
- check: how the threads you started are doing (running, waiting on the user, finished) and the last thing each wrote. Runs right away.
Use it for work that should go on independently of this thread, e.g. separate tasks the user asked for at once, or a follow-up worth its own thread. For research whose answer you need here, use spawn_agent instead.`;

export interface ThreadToolOptions {
  /** Whether the user lets new threads start without a card, where they were proposed. */
  autoApprove?: () => boolean;
}

export function threadAppTool(
  host: ThreadStarterHost,
  opts: ThreadToolOptions = {},
) {
  return appTool({
    domain: 'thread',
    description: DESCRIPTION,
    schema: Input,
    autoApprove: () => Boolean(opts.autoApprove?.()),
    propose(input) {
      if (input.action === 'check') return null;
      const title = input.title?.trim();
      const prompt = input.prompt?.trim();
      if (!title || !prompt)
        throw new Error('start needs a title and a prompt.');

      return {
        domain: 'thread',
        ...host.plan({
          title,
          prompt,
          ...(input.project && {project: input.project}),
        }),
        ...(input.reason && {reason: input.reason}),
      };
    },
    revise(proposed, revised) {
      // The user may only move it to another of the places offered, and rename it.
      const place = proposed.places.find(
        p =>
          p.projectId === revised.projectId &&
          p.worktreeId === revised.worktreeId &&
          p.placement === revised.placement,
      );

      if (!place) throw new Error("That isn't a place this thread can run.");

      return {
        ...proposed,
        projectId: place.projectId,
        worktreeId: place.worktreeId,
        placement: place.placement,
        title: revised.title.trim().slice(0, 200) || proposed.title,
      };
    },
    async run(input, approved) {
      try {
        if (!approved) return ok(host.check(input.thread), 'Checked threads');

        return ok(
          host.start(approved.proposal),
          `Started ${approved.proposal.title}`,
        );
      } catch (err) {
        return fail((err as Error).message);
      }
    },
  });
}
