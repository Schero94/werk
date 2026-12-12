import {z} from 'zod';

import type {BotFace, BotShape} from './bots.ts';
import {Id, Placement} from './inputs.ts';

/** Recommended model and effort for the board preset and its precreated bots. */
export const RECOMMENDED_BOARD_MODEL_ID = 'gemini-4-neon';
export const RECOMMENDED_BOARD_MODEL_LABEL = 'Gemini 4 Neon';
export const RECOMMENDED_BOARD_EFFORT = 'medium';

/** Matches an enabled model config that corresponds to Gemini 4 Neon across providers. */
export function isRecommendedBoardModel(model: {
  id: string;
  modelId?: string;
  name?: string;
}): boolean {
  const id = model.id.toLowerCase();
  const modelId = model.modelId?.toLowerCase() ?? '';
  const name = model.name?.toLowerCase() ?? '';

  return (
    modelId === RECOMMENDED_BOARD_MODEL_ID ||
    modelId.endsWith(`/${RECOMMENDED_BOARD_MODEL_ID}`) ||
    id === RECOMMENDED_BOARD_MODEL_ID ||
    id.endsWith(`/${RECOMMENDED_BOARD_MODEL_ID}`) ||
    name.includes('gemini 4 neon')
  );
}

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

/** A project's board configuration: its ordered stages and optional default model/effort. */
export const ProjectBoard = z
  .object({
    stages: z.array(BoardStage).min(1).max(12),
    /** Model id used for new board threads (falls back to thread defaults when unset or unavailable). */
    model: z.string().min(1).max(200).optional(),
    /** Reasoning effort used for new board threads when the model supports it. */
    effort: z.string().min(1).max(40).optional(),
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
  /** Most recent bot that sent feedback to this card in its current stage. */
  lastBotFeedback?: {
    botId: string;
    botName: string;
    at: number;
  };
  /** Bot check-in state for the current stage. Absent when no check-in has started yet. */
  botReview?: {
    phase: 'waiting' | 'checked';
    pendingBotIds: string[];
    feedbackBotIds: string[];
  };
  /** Timestamp of the last stage transition. */
  updatedAt: number;
}

/** The single board preset for bug fixes and features: Prepare -> Build -> Proof. */
export const DEFAULT_BOARD_STAGES: readonly BoardStage[] = [
  {
    id: 'prepare',
    name: 'Prepare',
    prompt: [
      'Before writing production code, establish high-confidence baseline evidence and a clear implementation approach for the builder. Do not implement production code in Prepare (including while addressing Prepare bot feedback).',
      '',
      '- Bug fixes: reproduce the issue up to 3 ways (automated tests, standalone scripts, and the running app; stronger with all 3) and capture baseline failure evidence (logs, stack traces, outputs, and for any UI or interactive issue, a before video or screenshots from the running app so Proof has real baseline visuals to compare against).',
      '- New features: gather the relevant codebase context, constraints, prior decisions, and edge cases needed to design the feature.',
      '- Approach: outline which files or abstractions should own the change, which existing patterns to reuse, and why this fixes the root cause rather than patching a symptom.',
      '',
      'Explain what you found and verified in short, clear, readable terms without unnecessary prose. Address any relevant gaps raised by stage bots, then move this thread to Build with loop_board.',
    ].join('\n'),
    gate: 'auto',
  },
  {
    id: 'build',
    name: 'Build',
    prompt: [
      'Build the fix or feature end to end using the baseline evidence and approach from Prepare. Fix the underlying invariant rather than adding call-site band-aids, reuse existing codebase patterns instead of duplicating logic, remove superseded or dead code paths, and avoid speculative abstractions or unrelated edits.',
      '',
      'Review your full git diff before finishing to catch leftovers or drift, add or update tests, and verify checks pass. Explain what you changed and verified in short, clear, readable terms without unnecessary prose. Address any relevant challenges raised by stage bots, then move this thread to Proof with loop_board.',
    ].join('\n'),
    gate: 'auto',
  },
  {
    id: 'proof',
    name: 'Proof',
    prompt: [
      'Collect concrete before/after proof for human review: videos, screenshots, interactive previews, benchmarks, and check or test outputs. Visual proof is essential for the end user to agree that the change actually fixes their issue.',
      '',
      'For any UI, visual, or user-facing behavior change, showcase before/after videos, screenshots, or an interactive comparison in a live preview card using show_page (build a folder in this thread’s pages folder with the video/image assets and an index.html comparison page, then pass dir to show_page) so the user can watch and inspect the fix directly in the UI. Pair it with show_view for scannable check results, metrics, and clickable links, and use interactive show_page previews or other UI elements whenever they help the user verify the outcome. Do not rely on prose or metrics tables alone when the user needs to see the behavior.',
      '',
      'Keep accompanying text brief and clear without unnecessary prose, with easy access to links, file paths, assets, or other evidence. Address any gaps raised by stage bots, then move this thread to Prepare PR with loop_board (it will pause for user approval before PR preparation begins).',
    ].join('\n'),
    gate: 'you',
  },
  {
    id: 'prepare-pr',
    name: 'Prepare PR',
    prompt: [
      'Prepare the pull request and shepherd it until CI and reviews are green.',
      '',
      '- Ticket: create a ticket if one does not already exist for this work, and assign it to yourself.',
      '- Branch and PR: create or rename the branch from the ticket if not already using one, push it, and open the PR.',
      '- CI and reviews: keep an eye on CI checks and review comments from Devhub or Cubic, and address any valid feedback.',
      '- Do not stop until CI is green on both tests and reviews. Once everything is green and ready, ping the user with the PR and ticket links and call loop_board with action "move" to mark the task done.',
    ].join('\n'),
    gate: 'auto',
  },
];

/** Blueprint for a bot precreated when a project enables the board. */
export interface BoardPresetBot {
  stageId: string;
  name: string;
  summary: string;
  face: BotFace;
  shape: BotShape;
  job: string;
  triggerPrompt: string;
}

/** Precreated challenger and hardener bots attached to each board stage on setup. */
export const DEFAULT_BOARD_BOTS: readonly BoardPresetBot[] = [
  {
    stageId: 'prepare',
    name: 'Prepare Challenger',
    summary: 'Tries to break reproduction logic and spots missing context.',
    face: 'citrus',
    shape: 'cushion',
    job: 'You challenge and harden completed work in the Prepare stage before anything gets built. For bug fixes, check whether the agent reproduced the real root cause across automated tests, standalone scripts, and the running app, captured baseline visual evidence (a before video or screenshots) for any UI or interactive issue so Proof can compare before and after, and probe for edge cases or false diagnoses. For new features, check whether all relevant codebase context, constraints, and knowledge-base details were gathered and try to break the proposed assumptions. Also challenge the proposed implementation approach if it patches a symptom instead of the root cause, duplicates existing patterns, or puts logic in the wrong layer. Never edit code or capture evidence yourself: when gaps remain, message the thread via loop_threads and instruct the thread to fill those gaps (including recording baseline before videos or screenshots for UI/interactive bugs) before moving to Build. If the evidence, context, and approach are already solid with no material gaps, say so briefly in your own chat and do not message the thread.',
    triggerPrompt:
      'Review this thread’s latest completed turn in Prepare. Try to break its reproduction logic, feature research, and proposed approach: point out missing evidence (including baseline before videos or screenshots for UI/interactive issues), untested assumptions, edge cases, or design choices that patch symptoms instead of the root cause. Never do the work yourself: if concrete gaps remain, message the thread via loop_threads to instruct it on what to capture or fix; if everything is solid, note that here and do not message the thread.',
  },
  {
    stageId: 'build',
    name: 'Build Reviewer',
    summary: 'Hardens architecture, edge cases, and keeps scope tight.',
    face: 'iris',
    shape: 'orb',
    job: 'You challenge and harden completed work in the Build stage. Inspect the actual git diff and surrounding code (not just the agent summary) for architectural soundness, root-cause correctness, scope creep, edge-case bugs, regressions, and unnecessary complexity. Push back on symptom patches or call-site band-aids, duplicated logic, inconsistent codebase patterns, speculative abstractions, and leftover dead code. Never edit code yourself: when concrete issues remain, message the thread via loop_threads and instruct the thread with specific, actionable fixes before it moves to Proof. If the implementation is clean and no material issues remain, say so briefly in your own chat and do not message the thread.',
    triggerPrompt:
      'Review this thread’s latest completed turn in Build by inspecting the actual git diff and surrounding code. Push back on symptom patches, duplicated logic, inconsistent patterns, edge-case bugs, scope creep, speculative abstractions, or leftover dead code. Never edit code yourself: if concrete issues remain, message the thread via loop_threads with clear fix instructions; if everything looks solid, note that here and do not message the thread.',
  },
  {
    stageId: 'proof',
    name: 'Proof Auditor',
    summary: 'Checks before/after evidence and keeps handoff clear.',
    face: 'moss',
    shape: 'drop',
    job: 'You challenge and harden completed work in the Proof stage before human handoff. Visual proof is essential for the end user to agree that a UI, visual, or user-facing issue is actually fixed. Check that the thread gathered strong, directly inspectable before/after evidence (videos, screenshots, interactive previews, exact check or test commands with results, benchmarks, links, or file paths). Push back on prose-only claims ("tests passed", "verified in app") and reject metrics-only or text-only show_view summaries when the user needs to see before/after behavior. Never record videos, capture screenshots, or build show_page/show_view cards yourself: when proof or visual presentation is missing, message the thread via loop_threads and instruct the thread to capture the before/after videos or screenshots and showcase them in a live show_page preview card alongside show_view for scannable check results and links. If the proof is complete and ready for human review, say so briefly in your own chat and do not message the thread.',
    triggerPrompt:
      'Audit this thread’s latest completed turn in Proof before human review. Visual proof is required for the end user to agree on whether a UI or user-facing issue is fixed: reject prose-only claims and metrics-only show_view summaries when before/after visuals are needed. Never capture evidence or build preview cards yourself: if concrete before/after visuals (videos, screenshots, or interactive comparisons in a live show_page preview card, paired with show_view for check results, metrics, and links) or clarity are missing, message the thread via loop_threads and instruct the thread to produce and showcase them directly in the UI. If it is ready for review, note that here and do not message the thread.',
  },
];

/** Returns a project's configured board stages, falling back to the defaults. The final stage is never gated. */
export function projectBoardStages(
  board?: ProjectBoard | null,
): readonly BoardStage[] {
  const stages = board?.stages?.length ? board.stages : DEFAULT_BOARD_STAGES;
  const last = stages.at(-1);
  if (!last || last.gate !== 'you') return stages;

  return [...stages.slice(0, -1), {...last, gate: 'auto'}];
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
  /** When true, also update this project's board bots to match `board.model` and `board.effort`. */
  applyModelToBots: z.boolean().optional(),
});
export type UpdateBoardConfigInput = z.infer<typeof UpdateBoardConfigInput>;

export const EnableBoardInput = z.object({
  projectId: Id,
});
export type EnableBoardInput = z.infer<typeof EnableBoardInput>;

export interface EnableBoardResult {
  board: ProjectBoard;
  createdBotIds: string[];
  usedRecommendedModel: boolean;
  modelId: string | null;
  effort: string | null;
}

export const DeleteBoardInput = z.object({
  projectId: Id,
});
export type DeleteBoardInput = z.infer<typeof DeleteBoardInput>;

export interface DeleteBoardResult {
  removedThreadIds: string[];
  deletedBotIds: string[];
}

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
