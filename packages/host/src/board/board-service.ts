import {randomUUID} from 'node:crypto';

import type {MessageIntent} from '@n8n-loop/protocol';
import {
  type ApproveBoardCardInput,
  type BoardStage,
  DEFAULT_BOARD_BOTS,
  DEFAULT_BOARD_STAGES,
  type EnableBoardInput,
  type EnableBoardResult,
  isRecommendedBoardModel,
  type MoveBoardCardInput,
  type MoveBoardCardResult,
  type ProjectBoard,
  projectBoardStages,
  RECOMMENDED_BOARD_EFFORT,
  type RemoveFromBoardInput,
  type SendToBoardInput,
  type SendToBoardResult,
  type ThreadBoardState,
  type UpdateBoardConfigInput,
} from '@n8n-loop/protocol/host-api/board';

import type {AppContext} from '../app-context';
import type {StoredWorktree} from '../sources';
import type {StoredProject, ThreadMeta} from '../stores/workspace-store';
import {threadOwnSettings} from '../threads/thread-defaults';
import {worktreePlaces} from '../worktrees/worktree-service';
import * as wt from '../worktrees/worktrees';

const STOP_WORDS = new Set([
  'add',
  'fix',
  'update',
  'implement',
  'create',
  'make',
  'for',
  'the',
  'and',
  'with',
  'into',
  'from',
  'when',
  'that',
  'this',
  'to',
  'a',
  'an',
  'of',
  'in',
  'on',
]);

/** Clean short branch slug from a task title, deduplicated against existing worktree and git branches. */
async function makeBranchName(
  title: string,
  existingBranches: Set<string>,
  roots: readonly string[],
  branchExists: (root: string, name: string) => Promise<boolean>,
): Promise<string> {
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 0 && !STOP_WORDS.has(w));

  const fallback = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);

  const slug = (words.slice(0, 3).join('-') || fallback || 'board-task').slice(
    0,
    32,
  );

  const taken = async (name: string) => {
    if (existingBranches.has(name)) return true;

    for (const root of roots) {
      if (await branchExists(root, name)) return true;
    }

    return false;
  };

  let branch = `feat/${slug}`;

  for (let i = 2; await taken(branch); i++) {
    branch = `feat/${slug}-${i}`;
  }

  return branch;
}

/** Finds a stage by id or case-insensitive name. */
export function resolveStage(
  stages: readonly BoardStage[],
  query?: string,
): BoardStage {
  if (!query) return stages[0]!;
  const q = query.trim().toLowerCase();
  const exact = stages.find(
    s => s.id.toLowerCase() === q || s.name.toLowerCase() === q,
  );

  if (exact) return exact;
  throw new Error(
    `Unknown board stage "${query}". Stages are: ${stages.map(s => s.name).join(', ')}.`,
  );
}

function branchOfWorktree(w: StoredWorktree | undefined): string | null {
  return w?.repos[0]?.branch ?? w?.name ?? null;
}

function stageTurnMessage(
  stage: BoardStage,
  opts: {
    userPrompt?: string;
    sentBackFrom?: string;
    reason?: string;
  } = {},
): string | null {
  const parts: string[] = [];

  if (opts.userPrompt?.trim()) {
    parts.push(opts.userPrompt.trim());
  }

  if (opts.sentBackFrom) {
    parts.push(
      `[Board: sent back from ${opts.sentBackFrom} to ${stage.name}]${opts.reason ? `\nReason: ${opts.reason}` : ''}`,
    );
  } else if (!opts.userPrompt) {
    parts.push(`[Board: moved to ${stage.name}]`);
  }

  if (stage.prompt.trim()) {
    parts.push(stage.prompt.trim());
  }

  const text = parts.join('\n\n').trim();

  return text || null;
}

/** Creates a board-managed worktree when the project has git repositories; returns null for non-git projects. */
async function createBoardWorktree(
  ctx: AppContext,
  project: StoredProject,
  title: string,
  placement: 'local' | 'cloud',
): Promise<StoredWorktree | null> {
  const {machineFor, exclusive} = worktreePlaces(ctx);

  return exclusive(project.id, placement, async () => {
    const m = machineFor(project.id, placement);
    const roots = await m.roots();
    if (roots.length === 0) return null;

    const existing = new Set<string>(
      (project.worktrees ?? []).flatMap(w => w.repos.map(r => r.branch)),
    );

    const branch = await makeBranchName(title, existing, roots, (root, name) =>
      m.g.branchExists(root, name),
    );

    const id = randomUUID();
    const repos = await wt.createWorktrees(
      roots,
      m.dirFor(id),
      branch,
      undefined,
      m.g,
      m.copy,
    );

    const stored: StoredWorktree = {
      id,
      createdAt: Date.now(),
      repos,
      boardManaged: true,
      ...(placement === 'cloud' && {placement: 'cloud' as const}),
    };

    ctx.store.addWorktree(project.id, stored);

    return stored;
  });
}

function queueStagePrompt(
  ctx: AppContext,
  threadId: string,
  text: string | null,
  intent?: MessageIntent,
): void {
  if (!text) return;
  ctx.queue.add(
    threadId,
    {text, attachments: [], ...(intent && {intent})},
    {hold: ctx.threads.lastTurnStatus(threadId) === 'context-full'},
  );
}

const MAX_BOT_NAME_LENGTH = 60;

/**
 * Picks a unique bot name <= 60 chars, keeping the preset name intact by
 * truncating the project suffix and appending `#2`, `#3`, ... on collisions.
 */
function uniqueBoardBotName(
  baseName: string,
  projectName: string,
  takenNames: Set<string>,
): string {
  const base = baseName.trim().slice(0, MAX_BOT_NAME_LENGTH);

  if (!takenNames.has(base.toLowerCase())) {
    takenNames.add(base.toLowerCase());

    return base;
  }

  const trimmedProject = projectName.trim();

  const buildCandidate = (num?: number): string => {
    const numSuffix = num === undefined ? '' : ` #${num}`;
    const availableForProject =
      MAX_BOT_NAME_LENGTH - base.length - numSuffix.length - 3; // " (" + ")"

    if (trimmedProject && availableForProject >= 1) {
      let proj = trimmedProject;

      if (trimmedProject.length > availableForProject) {
        proj =
          availableForProject === 1
            ? trimmedProject.slice(0, 1)
            : `${trimmedProject.slice(0, availableForProject - 1)}…`;
      }

      return `${base} (${proj})${numSuffix}`;
    }

    const headLen = Math.max(1, MAX_BOT_NAME_LENGTH - numSuffix.length);

    return `${base.slice(0, headLen)}${numSuffix}`;
  };

  let candidate = buildCandidate();

  for (let n = 2; takenNames.has(candidate.toLowerCase()); n++) {
    candidate = buildCandidate(n);
  }

  takenNames.add(candidate.toLowerCase());

  return candidate;
}

export function boardService(ctx: AppContext) {
  const {store} = ctx;

  function requireProject(projectId: string): StoredProject {
    const p = store.project(projectId);
    if (!p) throw new Error('Project not found.');

    return p;
  }

  function requireThread(threadId: string): ThreadMeta {
    const t = store.thread(threadId);
    if (!t) throw new Error('Thread not found.');

    return t;
  }

  function requireBoardEnabled() {
    if (!ctx.settings.featureFlag('board')) {
      throw new Error(
        'Board is disabled. Turn on the Board feature flag in Settings → Feature flags.',
      );
    }
  }

  async function sendToBoard(
    input: SendToBoardInput,
  ): Promise<SendToBoardResult> {
    requireBoardEnabled();

    if ('threadId' in input) {
      const thread = requireThread(input.threadId);

      if (thread.archivedAt) {
        throw new Error('Archived threads cannot be sent to the board.');
      }

      if (thread.reviewOf) {
        throw new Error('Review threads cannot be sent to the board.');
      }

      if (thread.privateTo) {
        throw new Error('Private threads cannot be sent to the board.');
      }

      if (ctx.bots?.ofThread(thread.id)) {
        throw new Error('Bot threads cannot be sent to the board.');
      }

      const project = requireProject(thread.projectId);

      if (ctx.bots?.ofProject(project.id)) {
        throw new Error('Bot projects cannot use the board.');
      }

      const stages = projectBoardStages(project.board);
      const stage = resolveStage(stages, input.stageId);

      // If already on the board, delegate to moveBoardCard so leave/enter events stay consistent.
      if (thread.board) {
        const worktree = thread.worktreeId
          ? project.worktrees?.find(w => w.id === thread.worktreeId)
          : undefined;

        const branch = branchOfWorktree(worktree);

        if (thread.board.stageId === stage.id) {
          return {
            threadId: thread.id,
            worktreeId: thread.worktreeId,
            stageId: stage.id,
            branch,
          };
        }

        const moved = await moveBoardCard({
          threadId: thread.id,
          toStageId: stage.id,
          force: true,
        });

        return {
          threadId: moved.threadId,
          worktreeId: thread.worktreeId,
          stageId: moved.stageId,
          branch,
        };
      }

      const placement = ctx.effectivePlacement(thread.placement);

      let worktreeId = thread.worktreeId;
      let worktree: StoredWorktree | undefined = worktreeId
        ? project.worktrees?.find(w => w.id === worktreeId)
        : undefined;

      if (worktree) {
        store.markWorktreeBoardManaged(project.id, worktree.id);
      } else {
        if (ctx.threads.running?.(thread.id)) {
          throw new Error(
            'Wait for this thread to finish its current turn before moving it into a board worktree.',
          );
        }

        const created = await createBoardWorktree(
          ctx,
          project,
          thread.title,
          placement,
        );

        if (created) {
          worktree = created;
          worktreeId = created.id;
          store.setThreadsWorktree([thread.id], created.id);
          ctx.threads.invalidate(thread.id);
        }
      }

      const nextState: ThreadBoardState = {
        stageId: stage.id,
        status: 'working',
        updatedAt: Date.now(),
      };

      store.setThreadBoard(thread.id, nextState);
      ctx.broadcastWorkspace();

      const branch = branchOfWorktree(worktree);
      ctx.loopEvents.boardStageEntered({
        threadId: thread.id,
        stageId: stage.id,
        stageName: stage.name,
        branch,
      });

      const prompt = stageTurnMessage(stage);
      queueStagePrompt(ctx, thread.id, prompt, {
        kind: 'board',
        stageId: stage.id,
        stageName: stage.name,
      });

      return {threadId: thread.id, worktreeId, stageId: stage.id, branch};
    }

    // New item on the board: create a worktree + thread and kick off the first stage.
    const project = requireProject(input.projectId);

    if (ctx.bots?.ofProject(project.id)) {
      throw new Error('Bot projects cannot use the board.');
    }

    const stages = projectBoardStages(project.board);
    const stage = resolveStage(stages, input.stageId);
    const placements = ctx.placements();
    const preferred =
      input.placement ??
      (project.defaultPlacement === 'cloud' && placements.includes('cloud')
        ? 'cloud'
        : placements.includes('local')
          ? 'local'
          : 'cloud');

    const placement = ctx.effectivePlacement(preferred);

    const worktree = await createBoardWorktree(
      ctx,
      project,
      input.title,
      placement,
    );

    const boardModel = project.board?.model
      ? ctx.settings.model(project.board.model)
      : undefined;

    const model = boardModel ?? ctx.settings.modelFor(null);
    const own = threadOwnSettings(ctx.settings, model?.id);
    const boardEffort =
      boardModel &&
      project.board?.effort &&
      boardModel.reasoning?.levels?.includes(project.board.effort)
        ? project.board.effort
        : undefined;

    const boardState: ThreadBoardState = {
      stageId: stage.id,
      status: 'working',
      updatedAt: Date.now(),
    };

    const thread = store.createThread(
      project.id,
      input.title,
      model?.id,
      worktree?.id,
      placement,
      {
        ...own,
        ...(boardEffort && {effort: boardEffort}),
        board: boardState,
      },
    );

    ctx.broadcastWorkspace();

    const branch = branchOfWorktree(worktree ?? undefined);
    ctx.loopEvents.boardStageEntered({
      threadId: thread.id,
      stageId: stage.id,
      stageName: stage.name,
      branch,
    });

    const userPrompt = input.prompt?.trim()
      ? `${input.title}\n\n${input.prompt.trim()}`
      : input.title;

    const text = stageTurnMessage(stage, {userPrompt});
    queueStagePrompt(ctx, thread.id, text);

    return {
      threadId: thread.id,
      worktreeId: worktree?.id ?? null,
      stageId: stage.id,
      branch,
    };
  }

  async function moveBoardCard(
    input: MoveBoardCardInput,
  ): Promise<MoveBoardCardResult> {
    requireBoardEnabled();
    const thread = requireThread(input.threadId);

    if (thread.archivedAt) {
      throw new Error('Archived threads cannot be moved on the board.');
    }

    const project = requireProject(thread.projectId);
    const stages = projectBoardStages(project.board);
    const target = resolveStage(stages, input.toStageId);

    if (!thread.board) {
      const sent = await sendToBoard({
        threadId: thread.id,
        stageId: target.id,
      });

      return {
        threadId: sent.threadId,
        stageId: sent.stageId,
        status: 'working',
      };
    }

    const currentIdx = stages.findIndex(s => s.id === thread.board!.stageId);
    const targetIdx = stages.findIndex(s => s.id === target.id);
    const currentStage = currentIdx >= 0 ? stages[currentIdx]! : stages[0]!;

    if (currentIdx >= 0 && targetIdx === currentIdx) {
      if (
        currentIdx === stages.length - 1 &&
        currentStage.gate === 'you' &&
        !input.force
      ) {
        const waiting: ThreadBoardState = {
          ...thread.board,
          status: 'waiting',
          pendingStageId: currentStage.id,
          updatedAt: Date.now(),
        };

        store.setThreadBoard(thread.id, waiting);
        ctx.broadcastWorkspace();

        return {
          threadId: thread.id,
          stageId: currentStage.id,
          status: 'waiting',
          pausedForGate: true,
          pendingStageId: currentStage.id,
        };
      }

      throw new Error(`Thread is already in stage "${currentStage.name}".`);
    }

    const isForward = targetIdx > currentIdx;
    const isSendBack = targetIdx < currentIdx;

    if (isForward && currentStage.gate === 'you' && !input.force) {
      const waiting: ThreadBoardState = {
        ...thread.board,
        status: 'waiting',
        pendingStageId: target.id,
        updatedAt: Date.now(),
      };

      store.setThreadBoard(thread.id, waiting);
      ctx.broadcastWorkspace();

      return {
        threadId: thread.id,
        stageId: currentStage.id,
        status: 'waiting',
        pausedForGate: true,
        pendingStageId: target.id,
      };
    }

    const isLast = targetIdx === stages.length - 1;
    const nextStatus = isSendBack
      ? 'sent-back'
      : isLast && !target.prompt.trim()
        ? 'done'
        : 'working';

    const nextState: ThreadBoardState = {
      stageId: target.id,
      status: nextStatus,
      ...(isSendBack && input.reason ? {sentBackReason: input.reason} : {}),
      ...(isSendBack ? {sentBackFrom: currentStage.id} : {}),
      updatedAt: Date.now(),
    };

    store.setThreadBoard(thread.id, nextState);
    ctx.broadcastWorkspace();

    const worktree = thread.worktreeId
      ? project.worktrees?.find(w => w.id === thread.worktreeId)
      : undefined;

    const branch = branchOfWorktree(worktree);

    ctx.loopEvents.boardStageLeft({
      threadId: thread.id,
      stageId: currentStage.id,
      stageName: currentStage.name,
      toStageName: target.name,
      branch,
    });

    if (isSendBack) {
      ctx.loopEvents.boardSentBack({
        threadId: thread.id,
        stageId: target.id,
        stageName: target.name,
        fromStageName: currentStage.name,
        reason: input.reason,
        branch,
      });
    }

    ctx.loopEvents.boardStageEntered({
      threadId: thread.id,
      stageId: target.id,
      stageName: target.name,
      fromStageName: currentStage.name,
      branch,
    });

    const prompt = stageTurnMessage(target, {
      ...(isSendBack && {
        sentBackFrom: currentStage.name,
        reason: input.reason,
      }),
    });

    queueStagePrompt(ctx, thread.id, prompt, {
      kind: 'board',
      stageId: target.id,
      stageName: target.name,
      fromStageName: currentStage.name,
      ...(isSendBack && {sentBack: true}),
      ...(isSendBack && input.reason ? {reason: input.reason} : {}),
    });

    return {
      threadId: thread.id,
      stageId: target.id,
      status: nextStatus,
    };
  }

  async function approveBoardCard(
    input: ApproveBoardCardInput,
  ): Promise<MoveBoardCardResult> {
    requireBoardEnabled();
    const thread = requireThread(input.threadId);
    if (!thread.board) throw new Error('Thread is not on the board.');

    if (thread.board.status !== 'waiting') {
      throw new Error('Thread is not waiting for approval.');
    }

    const project = requireProject(thread.projectId);
    const stages = projectBoardStages(project.board);
    const currentIdx = stages.findIndex(s => s.id === thread.board!.stageId);
    const pendingValid =
      thread.board.pendingStageId &&
      stages.some(s => s.id === thread.board!.pendingStageId)
        ? thread.board.pendingStageId
        : undefined;

    const nextStageId =
      pendingValid ??
      stages[currentIdx >= 0 ? Math.min(currentIdx + 1, stages.length - 1) : 0]!
        .id;

    if (nextStageId === thread.board.stageId) {
      store.setThreadBoard(thread.id, {
        stageId: thread.board.stageId,
        status: 'done',
        updatedAt: Date.now(),
      });

      ctx.broadcastWorkspace();

      return {
        threadId: thread.id,
        stageId: thread.board.stageId,
        status: 'done',
      };
    }

    return moveBoardCard({
      threadId: thread.id,
      toStageId: nextStageId,
      force: true,
    });
  }

  function removeFromBoard(input: RemoveFromBoardInput): void {
    requireBoardEnabled();
    const thread = requireThread(input.threadId);
    if (!thread.board) return;
    store.setThreadBoard(thread.id, undefined);
    ctx.broadcastWorkspace();
  }

  function updateBoardConfig(input: UpdateBoardConfigInput): void {
    requireBoardEnabled();
    const project = requireProject(input.projectId);
    const seen = new Set<string>();

    for (const s of input.board.stages) {
      const key = s.id.trim().toLowerCase();

      if (seen.has(key)) {
        throw new Error(`Duplicate board stage ID "${s.id}".`);
      }

      seen.add(key);
    }

    const nextBoard: ProjectBoard = {
      ...input.board,
      ...(input.board.model === undefined &&
        project.board?.model && {model: project.board.model}),
      ...(input.board.effort === undefined &&
        project.board?.effort && {effort: project.board.effort}),
    };

    store.updateBoard(input.projectId, nextBoard);

    // Reconcile any cards pointing at stages that were removed.
    const validIds = new Set(input.board.stages.map(s => s.id));
    const fallbackStageId = input.board.stages[0]!.id;

    for (const t of store.threads ?? []) {
      if (t.projectId !== input.projectId || !t.board) continue;
      const stageMissing = !validIds.has(t.board.stageId);
      const pendingMissing = Boolean(
        t.board.pendingStageId && !validIds.has(t.board.pendingStageId),
      );

      if (!stageMissing && !pendingMissing) continue;

      const nextStageId = stageMissing ? fallbackStageId : t.board.stageId;
      const nextStatus =
        t.board.status === 'waiting' && (stageMissing || pendingMissing)
          ? 'working'
          : t.board.status;

      store.setThreadBoard(t.id, {
        ...t.board,
        stageId: nextStageId,
        status: nextStatus,
        ...(pendingMissing || stageMissing ? {pendingStageId: undefined} : {}),
        updatedAt: Date.now(),
      });
    }

    ctx.broadcastWorkspace();
  }

  function enableBoard(input: EnableBoardInput): EnableBoardResult {
    requireBoardEnabled();
    const project = requireProject(input.projectId);

    if (ctx.bots?.ofProject(project.id)) {
      throw new Error('Bot projects cannot use the board.');
    }

    const defaultModel = ctx.settings.modelFor(null);
    const recommendedModel =
      defaultModel && isRecommendedBoardModel(defaultModel)
        ? defaultModel
        : ctx.settings.models.find(isRecommendedBoardModel);

    const usedRecommendedModel = Boolean(recommendedModel);
    const chosenModel = recommendedModel ?? defaultModel;
    const chosenEffort = usedRecommendedModel
      ? recommendedModel?.reasoning?.levels?.includes(RECOMMENDED_BOARD_EFFORT)
        ? RECOMMENDED_BOARD_EFFORT
        : (recommendedModel?.effort ?? undefined)
      : threadOwnSettings(ctx.settings, chosenModel?.id).effort;

    const existingPrompts = new Map(
      (project.board?.stages ?? []).map(s => [s.id, s.prompt]),
    );

    const board: ProjectBoard = {
      stages: DEFAULT_BOARD_STAGES.map(stage => ({
        ...stage,
        prompt: existingPrompts.get(stage.id) ?? stage.prompt,
      })),
      ...(usedRecommendedModel && chosenModel && {model: chosenModel.id}),
      ...(usedRecommendedModel && chosenEffort && {effort: chosenEffort}),
    };

    store.updateBoard(project.id, board);

    const createdBotIds: string[] = [];

    if (ctx.bots) {
      const existingBots = ctx.bots.all();
      const takenNames = new Set(existingBots.map(b => b.name.toLowerCase()));
      const folders = project.sources
        .filter(s => s.kind === 'folder')
        .map(s => s.path);

      for (const preset of DEFAULT_BOARD_BOTS) {
        const alreadyListening = existingBots.some(bot =>
          (bot.triggers ?? []).some(
            t =>
              t.enabled &&
              t.when.event === 'board.stage.entered' &&
              Boolean(t.when.match?.project?.includes(project.id)) &&
              Boolean(t.when.match?.stage?.includes(preset.stageId)),
          ),
        );

        if (alreadyListening) continue;

        const botName = uniqueBoardBotName(
          preset.name,
          project.name,
          takenNames,
        );

        const created = ctx.bots.save(null, {
          name: botName,
          job: preset.job,
          face: preset.face,
          shape: preset.shape,
          mcpServers: [],
          ...(folders.length > 0 && {folders}),
          policy: ctx.settings.policy,
          ...(chosenModel && {model: chosenModel.id}),
          routines: [],
          triggers: [
            {
              when: {
                source: 'loop',
                event: 'board.stage.entered',
                match: {
                  project: [project.id],
                  stage: [preset.stageId],
                },
              },
              prompt: preset.triggerPrompt,
              enabled: true,
            },
          ],
        });

        if (chosenEffort) {
          store.updateThread(created.threadId, {effort: chosenEffort});
        }

        createdBotIds.push(created.id);
      }
    }

    ctx.broadcastWorkspace();

    return {
      board,
      createdBotIds,
      usedRecommendedModel,
      modelId: chosenModel?.id ?? null,
      effort: chosenEffort ?? null,
    };
  }

  return {
    sendToBoard,
    moveBoardCard,
    approveBoardCard,
    removeFromBoard,
    updateBoardConfig,
    enableBoard,
  };
}
