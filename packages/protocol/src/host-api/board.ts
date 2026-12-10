import {z} from 'zod';

import {Id, Placement} from './inputs.ts';

/** Whether a stage moves on by itself once the agent finishes, or pauses for the user. */
export const BoardStageGate = z.enum(['auto', 'you']);
export type BoardStageGate = z.infer<typeof BoardStageGate>;

/** One column on a project's board. */
export const BoardStage = z.object({
  id: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(60),
  prompt: z.string().max(4000),
  gate: BoardStageGate,
});
export type BoardStage = z.infer<typeof BoardStage>;

/** A project's board configuration: its ordered stages. */
export const ProjectBoard = z
  .object({
    stages: z.array(BoardStage).min(1).max(12),
  })
  .refine(
    b =>
      new Set(b.stages.map(s => s.id.trim().toLowerCase())).size ===
      b.stages.length,
    {
      message: 'Board stage IDs must be unique.',
    },
  );
export type ProjectBoard = z.infer<typeof ProjectBoard>;

/** Where a thread stands inside its current board stage. */
export const BoardCardStatus = z.enum([
  'working',
  'waiting',
  'sent-back',
  'done',
]);
export type BoardCardStatus = z.infer<typeof BoardCardStatus>;

/** Board state attached to a thread when it is on its project's board. */
export interface ThreadBoardState {
  stageId: string;
  status: BoardCardStatus;
  /** When paused at a gate (`status: 'waiting'`), the stage the card wants to move to next. */
  pendingStageId?: string;
  /** Reason provided when sent back from a later stage. */
  sentBackReason?: string;
  /** Stage id it was sent back from. */
  sentBackFrom?: string;
  /** Timestamp of the last stage transition. */
  updatedAt: number;
}

/** The default conveyor belt every project starts with. */
export const DEFAULT_BOARD_STAGES: readonly BoardStage[] = [
  {
    id: 'plan',
    name: 'Plan',
    prompt:
      'Read the relevant files and write a short, concrete implementation plan before editing code. When the plan is ready, move this thread to Build with loop_board.',
    gate: 'auto',
  },
  {
    id: 'build',
    name: 'Build',
    prompt:
      'Implement the plan in this worktree, add tests, and verify everything passes. When ready for review, move this thread to Review with loop_board.',
    gate: 'auto',
  },
  {
    id: 'review',
    name: 'Review',
    prompt:
      'Review the diff for bugs, edge cases, and missing tests. If anything needs fixing, send it back to Build with a clear reason; otherwise advance to Ship with loop_board.',
    gate: 'you',
  },
  {
    id: 'ship',
    name: 'Ship',
    prompt:
      'Summarize the changes clearly and prepare the branch for landing or PR.',
    gate: 'auto',
  },
];

/** Returns a project's configured board stages, falling back to the defaults. */
export function projectBoardStages(
  board?: ProjectBoard | null,
): readonly BoardStage[] {
  return board?.stages?.length ? board.stages : DEFAULT_BOARD_STAGES;
}

/** Input to send either a brand-new item (creating a worktree + thread) or an existing thread onto the board. */
export const SendToBoardInput = z.union([
  z.object({
    /** Existing thread to place on the board. */
    threadId: Id,
    stageId: z.string().trim().min(1).max(60).optional(),
  }),
  z.object({
    /** Create a new worktree + thread in this project and place it on the board. */
    projectId: Id,
    title: z.string().trim().min(1).max(400),
    prompt: z.string().max(20_000).optional(),
    stageId: z.string().trim().min(1).max(60).optional(),
    placement: Placement.optional(),
  }),
]);
export type SendToBoardInput = z.infer<typeof SendToBoardInput>;

export const MoveBoardCardInput = z.object({
  threadId: Id,
  toStageId: z.string().trim().min(1).max(60),
  reason: z.string().trim().max(2000).optional(),
  /** True when the user moves the card directly (bypasses gates). */
  force: z.boolean().optional(),
});
export type MoveBoardCardInput = z.infer<typeof MoveBoardCardInput>;

export const ApproveBoardCardInput = z.object({
  threadId: Id,
});
export type ApproveBoardCardInput = z.infer<typeof ApproveBoardCardInput>;

export const RemoveFromBoardInput = z.object({
  threadId: Id,
});
export type RemoveFromBoardInput = z.infer<typeof RemoveFromBoardInput>;

export const UpdateBoardConfigInput = z.object({
  projectId: Id,
  board: ProjectBoard,
});
export type UpdateBoardConfigInput = z.infer<typeof UpdateBoardConfigInput>;

export interface SendToBoardResult {
  threadId: string;
  worktreeId: string | null;
  stageId: string;
  branch: string | null;
}

export interface MoveBoardCardResult {
  threadId: string;
  stageId: string;
  status: BoardCardStatus;
  pausedForGate?: boolean;
  pendingStageId?: string;
}
