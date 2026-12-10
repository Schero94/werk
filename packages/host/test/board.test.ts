import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  DEFAULT_BOARD_BOTS,
  DEFAULT_BOARD_STAGES,
  ProjectBoard,
  projectBoardStages,
} from '@n8n-loop/protocol/host-api/board';
import {BotInput} from '@n8n-loop/protocol/host-api/bots';
import {
  type TriggerEvent,
  triggerMatches,
} from '@n8n-loop/protocol/host-api/triggers';

import type {AppContext} from '../src/app-context.ts';
import {boardService} from '../src/board/board-service.ts';
import {boardToolProvider} from '../src/board/board-tool.ts';
import {botSettingsTools} from '../src/bots/bot-settings-tool.ts';
import {LoopTriggerSource} from '../src/triggers/loop-source.ts';

function makeFakeContext(opts?: {
  boardEnabled?: boolean;
  models?: {
    id: string;
    modelId?: string;
    name?: string;
    contextWindow: number;
    effort?: string;
    reasoning?: {levels: string[]};
  }[];
  defaultModelId?: string;
}) {
  const boardEnabled = opts?.boardEnabled ?? true;
  const models = opts?.models ?? [
    {
      id: 'model-1',
      name: 'Default Model',
      contextWindow: 128_000,
      effort: 'high',
    },
  ];

  const defaultModel =
    models.find(m => m.id === opts?.defaultModelId) ?? models[0]!;

  const savedBots: any[] = [];
  const projects = new Map<string, any>([
    [
      'p1',
      {
        id: 'p1',
        name: 'Relay',
        sources: [],
        worktrees: [],
        createdAt: 1000,
      },
    ],
  ]);

  const threads = new Map<string, any>();
  const queued: {threadId: string; text: string}[] = [];
  const emitted: TriggerEvent[] = [];
  let nextId = 1;
  let nextBotId = 1;

  const loopEvents = new LoopTriggerSource({
    thread: id => {
      const t = threads.get(id);
      if (!t) return undefined;

      return {id: t.id, title: t.title, projectId: t.projectId};
    },
    projectName: id => projects.get(id)?.name,
    ofBot: () => false,
    events: () => [],
  });

  loopEvents.start(e => emitted.push(e));

  const runningIds = new Set<string>();
  const botThreadIds = new Set<string>();

  const ctx = {
    store: {
      get projects() {
        return [...projects.values()];
      },
      get threads() {
        return [...threads.values()];
      },
      project: (id: string) => projects.get(id),
      thread: (id: string) => threads.get(id),
      createThread: (
        projectId: string,
        title: string,
        modelId: string | undefined,
        worktreeId: string | undefined,
        placement: string,
        extra: any,
      ) => {
        const id = `t${nextId++}`;
        const t = {
          id,
          projectId,
          title,
          modelId,
          effort: extra?.effort,
          worktreeId: worktreeId ?? null,
          placement,
          board: extra?.board,
          updatedAt: Date.now(),
        };

        threads.set(id, t);

        return t;
      },
      updateThread: (threadId: string, patch: Record<string, unknown>) => {
        const t = threads.get(threadId);
        if (t) Object.assign(t, patch);
      },
      setThreadBoard: (threadId: string, board: any) => {
        const t = threads.get(threadId);
        if (t) t.board = board;
      },
      updateBoard: (projectId: string, board: any) => {
        const p = projects.get(projectId);
        if (p) p.board = board;
      },
      markWorktreeBoardManaged: () => {},
      setThreadsWorktree: () => {},
      addWorktree: () => {},
    },
    settings: {
      models,
      defaultModel: () => defaultModel,
      modelFor: (id?: string | null) =>
        (id ? models.find(m => m.id === id) : undefined) ?? defaultModel,
      model: (id?: string | null) =>
        id ? models.find(m => m.id === id) : undefined,
      policy: 'default',
      network: true,
      defaultApprovalPolicy: 'suggest',
      defaultInternetAccess: true,
      worktreeCopy: [],
      featureFlag: (id: string) => (id === 'board' ? boardEnabled : false),
    },
    effectivePlacement: () => 'local',
    placements: () => ['local'],
    broadcastWorkspace: () => {},
    loopEvents,
    queue: {
      add: (threadId: string, msg: {text: string}) => {
        queued.push({threadId, text: msg.text});
      },
    },
    threads: {
      lastTurnStatus: () => 'idle',
      invalidate: () => {},
      running: (id: string) => runningIds.has(id),
    },
    git: {
      serialize: async (_id: string, fn: () => Promise<any>) => fn(),
    },
    gitLocks: {
      exclusive: async (_key: string, _ids: unknown, fn: () => Promise<any>) =>
        fn(),
    },
    env: {worktreesDir: '/tmp'},
    bots: {
      ofProject: (id: string) => (id === 'bot-proj' ? {id: 'b1'} : undefined),
      ofThread: (id: string) => (botThreadIds.has(id) ? {id: 'b1'} : undefined),
      all: () => savedBots,
      save: (_id: string | null, input: any) => {
        const id = `bot-${nextBotId++}`;
        const threadId = `bt-${id}`;
        threads.set(threadId, {
          id: threadId,
          projectId: `bp-${id}`,
          title: input.name,
          modelId: input.model,
          effort: undefined,
        });

        const created = {
          ...input,
          id,
          projectId: `bp-${id}`,
          threadId,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };

        savedBots.push(created);

        return created;
      },
    },
  } as unknown as AppContext;

  return {
    ctx,
    projects,
    threads,
    queued,
    emitted,
    runningIds,
    botThreadIds,
    savedBots,
  };
}

test('board trigger matching filters by stage and project', () => {
  const ev: TriggerEvent = {
    source: 'loop',
    type: 'board.stage.entered',
    at: 1000,
    fields: {project: 'p1', stage: 'review'},
    summary: '"Add HMAC" entered Review',
    details: [],
    threadId: 't1',
  };

  assert.equal(
    triggerMatches(
      {
        source: 'loop',
        event: 'board.stage.entered',
        match: {stage: ['review']},
      },
      ev,
    ),
    true,
  );

  assert.equal(
    triggerMatches(
      {source: 'loop', event: 'board.stage.entered', match: {stage: ['build']}},
      ev,
    ),
    false,
  );

  assert.equal(
    triggerMatches(
      {
        source: 'loop',
        event: 'board.stage.entered',
        match: {project: ['p1'], stage: ['review']},
      },
      ev,
    ),
    true,
  );
});

test('boardService end-to-end: send, move, gate pause, approve, send back, and events', async () => {
  const {ctx, threads, queued, emitted} = makeFakeContext();
  const svc = boardService(ctx);

  // 1. Send a new task to the board (starts in Prepare)
  const sent = await svc.sendToBoard({
    projectId: 'p1',
    title: 'Add webhook signatures',
  });

  assert.equal(sent.stageId, 'prepare');
  assert.equal(threads.get(sent.threadId)?.board?.stageId, 'prepare');
  assert.equal(threads.get(sent.threadId)?.board?.status, 'working');
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0]!.type, 'board.stage.entered');
  assert.equal(emitted[0]!.fields.stage, 'prepare');
  assert.equal(queued.length, 1);

  // 2. Move Prepare -> Build (Prepare has gate: 'auto', so moves immediately)
  const movedBuild = await svc.moveBoardCard({
    threadId: sent.threadId,
    toStageId: 'build',
  });

  assert.equal(movedBuild.pausedForGate, undefined);
  assert.equal(movedBuild.stageId, 'build');
  assert.equal(movedBuild.status, 'working');
  assert.equal(
    emitted.some(
      e => e.type === 'board.stage.left' && e.fields.stage === 'prepare',
    ),
    true,
  );

  assert.equal(
    emitted.some(
      e => e.type === 'board.stage.entered' && e.fields.stage === 'build',
    ),
    true,
  );

  // 3. Move Build -> Proof (Build is auto, so moves to Proof)
  const movedProof = await svc.moveBoardCard({
    threadId: sent.threadId,
    toStageId: 'proof',
  });

  assert.equal(movedProof.pausedForGate, undefined);
  assert.equal(movedProof.stageId, 'proof');

  // 4. Pause on Proof human gate without force -> waiting for approval
  const gated = await svc.moveBoardCard({
    threadId: sent.threadId,
    toStageId: 'proof',
  });

  assert.equal(gated.pausedForGate, true);
  assert.equal(gated.stageId, 'proof');
  assert.equal(gated.status, 'waiting');
  assert.equal(threads.get(sent.threadId)?.board?.status, 'waiting');

  // 5. User approves the final gated card -> marks done!
  const approved = await svc.approveBoardCard({threadId: sent.threadId});
  assert.equal(approved.pausedForGate, undefined);
  assert.equal(approved.stageId, 'proof');
  assert.equal(approved.status, 'done');

  // 6. Send card back to Build with a reason
  const sentBack = await svc.moveBoardCard({
    threadId: sent.threadId,
    toStageId: 'build',
    reason: 'Missing constant-time signature check',
    force: true,
  });

  assert.equal(sentBack.pausedForGate, undefined);
  assert.equal(sentBack.stageId, 'build');
  assert.equal(sentBack.status, 'sent-back');
  assert.equal(
    threads.get(sent.threadId)?.board?.sentBackReason,
    'Missing constant-time signature check',
  );

  const backEvent = emitted.find(e => e.type === 'board.sent_back');
  assert.ok(backEvent);
  assert.equal(backEvent.fields.stage, 'build');
  assert.ok(
    queued.at(-1)?.text.includes('Missing constant-time signature check'),
  );

  // 7. Update board config
  const custom = DEFAULT_BOARD_STAGES.slice(0, 2);
  svc.updateBoardConfig({projectId: 'p1', board: {stages: custom}});
  assert.equal(projectBoardStages(ctx.store.project('p1')?.board).length, 2);

  // 8. Remove from board
  svc.removeFromBoard({threadId: sent.threadId});
  assert.equal(threads.get(sent.threadId)?.board, undefined);
});

test('board guards: duplicate stage IDs, self-moves, bot/review/private/archived threads, and mid-turn swap', async () => {
  // Duplicate stage IDs fail schema validation (case-insensitive)
  const dup = ProjectBoard.safeParse({
    stages: [
      {id: 'plan', name: 'Plan', prompt: '', gate: 'auto'},
      {id: 'Plan', name: 'Plan 2', prompt: '', gate: 'auto'},
    ],
  });

  assert.equal(dup.success, false);

  const {ctx, projects, threads, emitted, runningIds, botThreadIds} =
    makeFakeContext();

  projects.set('bot-proj', {
    id: 'bot-proj',
    name: 'Triage Bot',
    sources: [],
    worktrees: [],
    createdAt: 1000,
  });

  const svc = boardService(ctx);

  // Bot project rejected for new tasks
  await assert.rejects(
    () => svc.sendToBoard({projectId: 'bot-proj', title: 'Should fail'}),
    /Bot projects cannot use the board/,
  );

  // Review, private, bot, and running threads rejected
  threads.set('rev1', {
    id: 'rev1',
    projectId: 'p1',
    title: 'Review',
    worktreeId: null,
    placement: 'local',
    reviewOf: 't0',
  });

  await assert.rejects(
    () => svc.sendToBoard({threadId: 'rev1'}),
    /Review threads cannot be sent/,
  );

  threads.set('priv1', {
    id: 'priv1',
    projectId: 'p1',
    title: 'Private',
    worktreeId: null,
    placement: 'local',
    privateTo: 'bot-1',
  });

  await assert.rejects(
    () => svc.sendToBoard({threadId: 'priv1'}),
    /Private threads cannot be sent/,
  );

  threads.set('bot-t', {
    id: 'bot-t',
    projectId: 'p1',
    title: 'Bot thread',
    worktreeId: null,
    placement: 'local',
  });

  botThreadIds.add('bot-t');
  await assert.rejects(
    () => svc.sendToBoard({threadId: 'bot-t'}),
    /Bot threads cannot be sent/,
  );

  threads.set('run1', {
    id: 'run1',
    projectId: 'p1',
    title: 'Running thread',
    worktreeId: null,
    placement: 'local',
  });

  runningIds.add('run1');
  await assert.rejects(
    () => svc.sendToBoard({threadId: 'run1'}),
    /Wait for this thread to finish/,
  );

  // Normal thread: self-move rejected, sendToBoard on existing board card emits left+entered
  const sent = await svc.sendToBoard({projectId: 'p1', title: 'Normal task'});
  await assert.rejects(
    () => svc.moveBoardCard({threadId: sent.threadId, toStageId: 'prepare'}),
    /already in stage/,
  );

  await svc.sendToBoard({threadId: sent.threadId, stageId: 'build'});
  assert.equal(
    emitted.some(
      e => e.type === 'board.stage.left' && e.fields.stage === 'prepare',
    ),
    true,
  );

  // Archived thread rejected
  threads.get(sent.threadId).archivedAt = Date.now();
  await assert.rejects(
    () => svc.sendToBoard({threadId: sent.threadId, stageId: 'proof'}),
    /Archived threads cannot be sent to the board/,
  );

  await assert.rejects(
    () => svc.moveBoardCard({threadId: sent.threadId, toStageId: 'proof'}),
    /Archived threads cannot be moved on the board/,
  );
});

test('approveBoardCard guards and updateBoardConfig stage reconciliation', async () => {
  const {ctx, threads} = makeFakeContext();
  const svc = boardService(ctx);

  const sent = await svc.sendToBoard({projectId: 'p1', title: 'Gate test'});

  // Approving a non-waiting card fails
  await assert.rejects(
    () => svc.approveBoardCard({threadId: sent.threadId}),
    /not waiting for approval/,
  );

  // Move to Proof and hit the final human gate
  await svc.moveBoardCard({threadId: sent.threadId, toStageId: 'proof'});
  const gated = await svc.moveBoardCard({
    threadId: sent.threadId,
    toStageId: 'proof',
  });

  assert.equal(gated.pausedForGate, true);
  assert.equal(threads.get(sent.threadId).board.pendingStageId, 'proof');

  // Duplicate stage IDs rejected in updateBoardConfig
  assert.throws(
    () =>
      svc.updateBoardConfig({
        projectId: 'p1',
        board: {
          stages: [
            {id: 'prepare', name: 'Prepare', prompt: '', gate: 'auto'},
            {id: 'PREPARE', name: 'Prepare 2', prompt: '', gate: 'auto'},
          ],
        },
      }),
    /Duplicate board stage ID/,
  );

  // Remove 'proof' while card is on 'proof' -> reconciles cleanly and falls back to first stage
  svc.updateBoardConfig({
    projectId: 'p1',
    board: {stages: DEFAULT_BOARD_STAGES.slice(0, 2)},
  });

  assert.equal(threads.get(sent.threadId).board.pendingStageId, undefined);
  assert.equal(threads.get(sent.threadId).board.status, 'working');
  assert.equal(threads.get(sent.threadId).board.stageId, 'prepare');
});

test('boardToolProvider enforces project/thread boundaries and stage direction', async () => {
  const {ctx, projects, threads} = makeFakeContext();
  projects.set('bot-proj', {
    id: 'bot-proj',
    name: 'Triage Bot',
    sources: [],
    worktrees: [],
    createdAt: 1000,
  });

  const svc = boardService(ctx);
  const card = await svc.sendToBoard({projectId: 'p1', title: 'Tool test'});
  const provider = boardToolProvider(ctx, card.threadId);

  const runTool = async (input: Record<string, unknown>) => {
    const res = await (provider.tools!.loop_board as any).run(input, {
      toolCallId: 'tc1',
      emit: () => {},
      approved: {
        kind: 'app',
        proposal: {domain: 'board', action: input.action, title: 'test'},
      },
    });

    return typeof res === 'string' ? res : (res?.output ?? JSON.stringify(res));
  };

  // Bot project is excluded from resolveProject
  const botProjRes = await runTool({action: 'status', project: 'Triage Bot'});
  assert.match(String(botProjRes), /No project matches/);

  // Cannot mutate privateTo or reviewOf threads
  threads.set('priv-x', {
    id: 'priv-x',
    projectId: 'p1',
    title: 'Private',
    worktreeId: null,
    placement: 'local',
    privateTo: 'bot-1',
  });

  const privRes = await runTool({action: 'send', thread_id: 'priv-x'});
  assert.match(String(privRes), /Private threads cannot be modified/);

  // send_back on first stage fails; send_back forward fails
  const firstBack = await runTool({action: 'send_back'});
  assert.match(String(firstBack), /already on the first stage/);

  await svc.moveBoardCard({threadId: card.threadId, toStageId: 'build'});
  const fwdBack = await runTool({action: 'send_back', stage: 'proof'});
  assert.match(String(fwdBack), /must target an earlier stage/);

  // move on final gated stage (Proof) pauses for human approval
  await svc.moveBoardCard({
    threadId: card.threadId,
    toStageId: 'proof',
    force: true,
  });

  const lastMove = await runTool({action: 'move'});
  assert.match(String(lastMove), /waiting for user approval/);
  assert.equal(threads.get(card.threadId).board.status, 'waiting');
});

test('enableBoard creates preset stages and bots with Gemini 4 Neon at medium effort when enabled', async () => {
  const {ctx, projects, threads, savedBots} = makeFakeContext({
    models: [
      {
        id: 'anthropic/claude-sonnet',
        modelId: 'claude-sonnet',
        name: 'Claude Sonnet',
        contextWindow: 200_000,
        effort: 'high',
        reasoning: {levels: ['low', 'medium', 'high']},
      },
      {
        id: 'google/gemini-4-neon',
        modelId: 'gemini-4-neon',
        name: 'Gemini 4 Neon',
        contextWindow: 1_048_576,
        effort: 'high',
        reasoning: {levels: ['low', 'medium', 'high', 'xhigh']},
      },
    ],
    defaultModelId: 'anthropic/claude-sonnet',
  });

  const svc = boardService(ctx);
  const res = svc.enableBoard({projectId: 'p1'});

  assert.equal(res.usedRecommendedModel, true);
  assert.equal(res.modelId, 'google/gemini-4-neon');
  assert.equal(res.effort, 'medium');
  assert.deepEqual(
    res.board.stages.map(s => s.id),
    ['prepare', 'build', 'proof'],
  );

  assert.equal(projects.get('p1').board.model, 'google/gemini-4-neon');
  assert.equal(projects.get('p1').board.effort, 'medium');
  assert.equal(savedBots.length, DEFAULT_BOARD_BOTS.length);

  for (const bot of savedBots) {
    assert.equal(bot.model, 'google/gemini-4-neon');
    assert.equal(threads.get(bot.threadId).effort, 'medium');
    assert.equal(bot.triggers[0].when.event, 'board.stage.entered');
    assert.deepEqual(bot.triggers[0].when.match.project, ['p1']);
  }

  // New board threads inherit Gemini 4 Neon at medium effort
  const sent = await svc.sendToBoard({projectId: 'p1', title: 'Fix crash'});
  assert.equal(threads.get(sent.threadId).modelId, 'google/gemini-4-neon');
  assert.equal(threads.get(sent.threadId).effort, 'medium');

  // Re-enabling is idempotent and does not duplicate bots
  const again = svc.enableBoard({projectId: 'p1'});
  assert.equal(again.createdBotIds.length, 0);
  assert.equal(savedBots.length, DEFAULT_BOARD_BOTS.length);
});

test('enableBoard falls back to thread defaults when Gemini 4 Neon is not enabled', async () => {
  const {ctx, projects, threads, savedBots} = makeFakeContext({
    models: [
      {
        id: 'anthropic/claude-sonnet',
        modelId: 'claude-sonnet',
        name: 'Claude Sonnet',
        contextWindow: 200_000,
        effort: 'high',
        reasoning: {levels: ['low', 'medium', 'high']},
      },
    ],
    defaultModelId: 'anthropic/claude-sonnet',
  });

  const svc = boardService(ctx);
  const res = svc.enableBoard({projectId: 'p1'});

  assert.equal(res.usedRecommendedModel, false);
  assert.equal(res.modelId, 'anthropic/claude-sonnet');
  assert.equal(res.effort, 'high');
  assert.equal(projects.get('p1').board.model, undefined);
  assert.equal(projects.get('p1').board.effort, undefined);
  assert.equal(savedBots.length, DEFAULT_BOARD_BOTS.length);

  for (const bot of savedBots) {
    assert.equal(bot.model, 'anthropic/claude-sonnet');
    assert.equal(threads.get(bot.threadId).effort, 'high');
  }

  const sent = await svc.sendToBoard({projectId: 'p1', title: 'New feature'});
  assert.equal(threads.get(sent.threadId).modelId, 'anthropic/claude-sonnet');
  assert.equal(threads.get(sent.threadId).effort, 'high');
});

test('enableBoard keeps bot names <= 60 chars and unique across long and duplicate project names', () => {
  const {ctx, projects, savedBots} = makeFakeContext();

  projects.set('p-long', {
    id: 'p-long',
    name: 'a'.repeat(70),
    sources: [],
    worktrees: [],
    createdAt: 1001,
  });

  projects.set('p-short-1', {
    id: 'p-short-1',
    name: 'Short',
    sources: [],
    worktrees: [],
    createdAt: 1002,
  });

  projects.set('p-short-2', {
    id: 'p-short-2',
    name: 'Short',
    sources: [],
    worktrees: [],
    createdAt: 1003,
  });

  const svc = boardService(ctx);
  svc.enableBoard({projectId: 'p1'});
  svc.enableBoard({projectId: 'p-long'});
  svc.enableBoard({projectId: 'p-short-1'});
  svc.enableBoard({projectId: 'p-short-2'});

  assert.equal(savedBots.length, DEFAULT_BOARD_BOTS.length * 4);

  const seenLower = new Set<string>();

  for (const bot of savedBots) {
    assert.ok(
      bot.name.length <= 60,
      `Bot name "${bot.name}" exceeded 60 chars (${bot.name.length})`,
    );

    assert.equal(
      BotInput.shape.name.safeParse(bot.name).success,
      true,
      `BotInput.name rejected "${bot.name}"`,
    );

    assert.equal(
      seenLower.has(bot.name.toLowerCase()),
      false,
      `Duplicate bot name "${bot.name}"`,
    );

    seenLower.add(bot.name.toLowerCase());
  }

  // Long project bots keep their distinct preset prefixes intact
  const longBots = savedBots.slice(
    DEFAULT_BOARD_BOTS.length,
    DEFAULT_BOARD_BOTS.length * 2,
  );

  assert.ok(longBots[0].name.startsWith('Prepare Challenger ('));
  assert.ok(longBots[1].name.startsWith('Build Reviewer ('));
  assert.ok(longBots[2].name.startsWith('Proof Auditor ('));
});

test('sendToBoard does not force saved board.effort when saved board.model is unavailable', async () => {
  const {ctx, projects, threads} = makeFakeContext({
    models: [
      {
        id: 'anthropic/claude-sonnet',
        modelId: 'claude-sonnet',
        name: 'Claude Sonnet',
        contextWindow: 200_000,
        effort: 'high',
        reasoning: {levels: ['low', 'medium', 'high']},
      },
    ],
    defaultModelId: 'anthropic/claude-sonnet',
  });

  projects.get('p1').board = {
    stages: [...DEFAULT_BOARD_STAGES],
    model: 'google/gemini-4-neon',
    effort: 'medium',
  };

  const svc = boardService(ctx);
  const sent = await svc.sendToBoard({
    projectId: 'p1',
    title: 'Fallback effort test',
  });

  assert.equal(threads.get(sent.threadId).modelId, 'anthropic/claude-sonnet');
  assert.equal(threads.get(sent.threadId).effort, 'high');
});

test('board feature flag disables board service, tool, and board bot triggers', async () => {
  const {ctx, threads} = makeFakeContext({boardEnabled: false});
  const svc = boardService(ctx);

  threads.set('t-off', {
    id: 't-off',
    projectId: 'p1',
    title: 'Disabled card',
    worktreeId: null,
    placement: 'local',
    board: {stageId: 'plan', status: 'waiting', updatedAt: Date.now()},
  });

  await assert.rejects(
    () => svc.sendToBoard({projectId: 'p1', title: 'New task'}),
    /Board is disabled/,
  );

  await assert.rejects(
    () => svc.moveBoardCard({threadId: 't-off', toStageId: 'build'}),
    /Board is disabled/,
  );

  await assert.rejects(
    () => svc.approveBoardCard({threadId: 't-off'}),
    /Board is disabled/,
  );

  assert.throws(
    () => svc.removeFromBoard({threadId: 't-off'}),
    /Board is disabled/,
  );

  assert.throws(
    () =>
      svc.updateBoardConfig({
        projectId: 'p1',
        board: {
          stages: [{id: 'plan', name: 'Plan', prompt: 'p', gate: 'auto'}],
        },
      }),
    /Board is disabled/,
  );

  const provider = boardToolProvider(ctx, 't-off');
  const toolRes = await (provider.tools!.loop_board as any).run(
    {action: 'status'},
    {
      threadId: 't-off',
      signal: new AbortController().signal,
      ask: async () => true,
    },
  );

  assert.match(JSON.stringify(toolRes), /Board is disabled/);

  const botTools = botSettingsTools({
    self: () => undefined,
    bots: () => [],
    events: () => [],
    save: () => {
      throw new Error('should not save');
    },
    apps: () => [],
    knownModel: () => true,
    rebuild: () => {},
    boardEnabled: false,
  });

  await assert.rejects(
    () =>
      (botTools.tools!.loop_bots as any).run(
        {
          action: 'create',
          name: 'Board Watcher',
          job: 'Watch board stages.',
          triggers: [
            {
              when: {source: 'loop', event: 'board.stage.entered'},
              prompt: 'Handle stage entry',
            },
          ],
        },
        {
          threadId: 't-off',
          signal: new AbortController().signal,
          ask: async () => true,
        },
      ),
    /Board triggers require the Board feature flag/,
  );
});
