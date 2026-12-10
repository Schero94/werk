import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  DEFAULT_BOARD_STAGES,
  ProjectBoard,
  projectBoardStages,
} from '@n8n-loop/protocol/host-api/board';
import {
  type TriggerEvent,
  triggerMatches,
} from '@n8n-loop/protocol/host-api/triggers';

import type {AppContext} from '../src/app-context.ts';
import {boardService} from '../src/board/board-service.ts';
import {boardToolProvider} from '../src/board/board-tool.ts';
import {botSettingsTools} from '../src/bots/bot-settings-tool.ts';
import {LoopTriggerSource} from '../src/triggers/loop-source.ts';

function makeFakeContext(opts?: {boardEnabled?: boolean}) {
  const boardEnabled = opts?.boardEnabled ?? true;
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
          worktreeId: worktreeId ?? null,
          placement,
          board: extra?.board,
          updatedAt: Date.now(),
        };

        threads.set(id, t);

        return t;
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
      defaultModel: () => ({id: 'model-1', contextWindow: 128_000}),
      modelFor: () => ({id: 'model-1', contextWindow: 128_000}),
      model: () => ({id: 'model-1', contextWindow: 128_000}),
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
    },
  } as unknown as AppContext;

  return {ctx, projects, threads, queued, emitted, runningIds, botThreadIds};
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

  // 1. Send a new task to the board (starts in Plan)
  const sent = await svc.sendToBoard({
    projectId: 'p1',
    title: 'Add webhook signatures',
  });

  assert.equal(sent.stageId, 'plan');
  assert.equal(threads.get(sent.threadId)?.board?.stageId, 'plan');
  assert.equal(threads.get(sent.threadId)?.board?.status, 'working');
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0]!.type, 'board.stage.entered');
  assert.equal(emitted[0]!.fields.stage, 'plan');
  assert.equal(queued.length, 1);

  // 2. Move Plan -> Build (Plan has gate: 'auto', so moves immediately)
  const movedBuild = await svc.moveBoardCard({
    threadId: sent.threadId,
    toStageId: 'build',
  });

  assert.equal(movedBuild.pausedForGate, undefined);
  assert.equal(movedBuild.stageId, 'build');
  assert.equal(movedBuild.status, 'working');
  assert.equal(
    emitted.some(
      e => e.type === 'board.stage.left' && e.fields.stage === 'plan',
    ),
    true,
  );

  assert.equal(
    emitted.some(
      e => e.type === 'board.stage.entered' && e.fields.stage === 'build',
    ),
    true,
  );

  // 3. Move Build -> Review (Build is auto, so moves to Review)
  const movedReview = await svc.moveBoardCard({
    threadId: sent.threadId,
    toStageId: 'review',
  });

  assert.equal(movedReview.pausedForGate, undefined);
  assert.equal(movedReview.stageId, 'review');

  // 4. Try to move Review -> Ship without force (Review has gate: 'you' -> pauses!)
  const gated = await svc.moveBoardCard({
    threadId: sent.threadId,
    toStageId: 'ship',
  });

  assert.equal(gated.pausedForGate, true);
  assert.equal(gated.stageId, 'review');
  assert.equal(gated.status, 'waiting');
  assert.equal(threads.get(sent.threadId)?.board?.status, 'waiting');

  // 5. User approves the gated card -> advances to Ship!
  const approved = await svc.approveBoardCard({threadId: sent.threadId});
  assert.equal(approved.pausedForGate, undefined);
  assert.equal(approved.stageId, 'ship');
  assert.equal(approved.status, 'working');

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
    () => svc.moveBoardCard({threadId: sent.threadId, toStageId: 'plan'}),
    /already in stage/,
  );

  await svc.sendToBoard({threadId: sent.threadId, stageId: 'build'});
  assert.equal(
    emitted.some(
      e => e.type === 'board.stage.left' && e.fields.stage === 'plan',
    ),
    true,
  );

  // Archived thread rejected
  threads.get(sent.threadId).archivedAt = Date.now();
  await assert.rejects(
    () => svc.sendToBoard({threadId: sent.threadId, stageId: 'review'}),
    /Archived threads cannot be sent to the board/,
  );

  await assert.rejects(
    () => svc.moveBoardCard({threadId: sent.threadId, toStageId: 'review'}),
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

  // Move to Review and hit the gate
  await svc.moveBoardCard({threadId: sent.threadId, toStageId: 'review'});
  const gated = await svc.moveBoardCard({
    threadId: sent.threadId,
    toStageId: 'ship',
  });

  assert.equal(gated.pausedForGate, true);
  assert.equal(threads.get(sent.threadId).board.pendingStageId, 'ship');

  // Duplicate stage IDs rejected in updateBoardConfig
  assert.throws(
    () =>
      svc.updateBoardConfig({
        projectId: 'p1',
        board: {
          stages: [
            {id: 'plan', name: 'Plan', prompt: '', gate: 'auto'},
            {id: 'PLAN', name: 'Plan 2', prompt: '', gate: 'auto'},
          ],
        },
      }),
    /Duplicate board stage ID/,
  );

  // Remove 'ship' while card has pendingStageId: 'ship' -> reconciles cleanly
  svc.updateBoardConfig({
    projectId: 'p1',
    board: {stages: DEFAULT_BOARD_STAGES.slice(0, 3)},
  });

  assert.equal(threads.get(sent.threadId).board.pendingStageId, undefined);
  assert.equal(threads.get(sent.threadId).board.status, 'working');

  // Remove 'review' while card is on 'review' -> falls back to first stage
  svc.updateBoardConfig({
    projectId: 'p1',
    board: {stages: DEFAULT_BOARD_STAGES.slice(0, 2)},
  });

  assert.equal(threads.get(sent.threadId).board.stageId, 'plan');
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
  const fwdBack = await runTool({action: 'send_back', stage: 'ship'});
  assert.match(String(fwdBack), /must target an earlier stage/);

  // move on final stage fails
  await svc.moveBoardCard({
    threadId: card.threadId,
    toStageId: 'ship',
    force: true,
  });

  const lastMove = await runTool({action: 'move'});
  assert.match(String(lastMove), /already on the final stage/);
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
