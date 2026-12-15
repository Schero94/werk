import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  executeVoiceTool,
  findBestByName,
} from '../src/renderer/src/features/voice/voice-actions.ts';
import type {
  VoiceAppBridge,
  VoiceAppSnapshot,
} from '../src/renderer/src/features/voice/voice-types.ts';

function makeSnapshot(
  overrides: Partial<VoiceAppSnapshot> = {},
): VoiceAppSnapshot {
  return {
    activeProjectId: 'p1',
    activeProjectName: 'rokura',
    activeThreadId: 't1',
    activeThreadTitle: 'Voice memo',
    activeThreadRunning: false,
    activeView: 'conversation',
    sidebarOpen: true,
    panelOpen: false,
    panelTab: 'changes',
    modelId: 'm1',
    modelName: 'Claude Opus 4.6',
    effort: 'medium',
    pendingApproval: null,
    projects: [
      {id: 'p1', name: 'rokura'},
      {id: 'p2', name: 'n8n-cloud'},
    ],
    threads: [
      {
        id: 't1',
        title: 'Voice memo',
        projectId: 'p1',
        projectName: 'rokura',
        status: 'idle',
        unread: false,
        failed: false,
        updatedAt: 200,
      },
      {
        id: 't2',
        title: 'Fix auth middleware',
        projectId: 'p2',
        projectName: 'n8n-cloud',
        status: 'waiting',
        unread: true,
        failed: false,
        updatedAt: 100,
      },
    ],
    bots: [{id: 'b1', name: 'Research Bot', threadId: 'bt1', status: 'idle'}],
    models: [
      {id: 'm1', name: 'Claude Opus 4.6', efforts: ['low', 'medium', 'high']},
      {id: 'm2', name: 'GPT-5.2', efforts: ['low', 'medium', 'high']},
    ],
    ...overrides,
  };
}

function makeBridge(snapshot: VoiceAppSnapshot) {
  const calls: Array<{fn: string; args: unknown}> = [];
  const bridge: VoiceAppBridge = {
    getSnapshot: () => snapshot,
    openThread: id => {
      calls.push({fn: 'openThread', args: id});
    },
    newThread: opts => {
      calls.push({fn: 'newThread', args: opts});
    },
    newWorktree: pid => {
      calls.push({fn: 'newWorktree', args: pid});
    },
    switchProject: pid => {
      calls.push({fn: 'switchProject', args: pid});
    },
    sendMessage: opts => {
      calls.push({fn: 'sendMessage', args: opts});
    },
    stopTurn: () => {
      calls.push({fn: 'stopTurn', args: null});
    },
    respondToApproval: opts => {
      calls.push({fn: 'respondToApproval', args: opts});
    },
    answerQuestion: opts => {
      calls.push({fn: 'answerQuestion', args: opts});
    },
    navigateView: opts => {
      calls.push({fn: 'navigateView', args: opts});
    },
    controlUi: opts => {
      calls.push({fn: 'controlUi', args: opts});
    },
    openBot: (botId, message) => {
      calls.push({fn: 'openBot', args: {botId, message}});
    },
    setModel: opts => {
      calls.push({fn: 'setModel', args: opts});
    },
    endVoiceSession: () => {
      calls.push({fn: 'endVoiceSession', args: null});
    },
  };

  return {bridge, calls};
}

test('findBestByName matches exact IDs, prefixes, substrings, and token overlap', () => {
  const items = [
    {id: 't1', label: 'Fix auth middleware'},
    {id: 't2', label: 'Billing webhooks refactor'},
  ];

  assert.equal(
    findBestByName(
      items,
      't2',
      i => i.id,
      i => i.label,
    )?.id,
    't2',
  );

  assert.equal(
    findBestByName(
      items,
      'auth',
      i => i.id,
      i => i.label,
    )?.id,
    't1',
  );

  assert.equal(
    findBestByName(
      items,
      'webhooks billing',
      i => i.id,
      i => i.label,
    )?.id,
    't2',
  );

  assert.equal(
    findBestByName(
      items,
      'nonexistent',
      i => i.id,
      i => i.label,
    ),
    undefined,
  );
});

test('switch_thread jumps to waiting thread or matches by title', async () => {
  const {bridge, calls} = makeBridge(makeSnapshot());
  const r1 = await executeVoiceTool('switch_thread', {waiting: true}, bridge);
  assert.equal(r1.ok, true);
  assert.deepEqual(calls[0], {fn: 'openThread', args: 't2'});

  const r2 = await executeVoiceTool(
    'switch_thread',
    {query: 'voice memo'},
    bridge,
  );

  assert.equal(r2.ok, true);
  assert.deepEqual(calls[1], {fn: 'openThread', args: 't1'});
});

test('new_thread creates worktree thread with prompt in named project', async () => {
  const {bridge, calls} = makeBridge(makeSnapshot());
  const res = await executeVoiceTool(
    'new_thread',
    {project: 'n8n-cloud', fresh_worktree: true, prompt: 'Run the test suite'},
    bridge,
  );

  assert.equal(res.ok, true);
  assert.deepEqual(calls[0], {
    fn: 'newThread',
    args: {
      projectId: 'p2',
      freshWorktree: true,
      prompt: 'Run the test suite',
    },
  });
});

test('respond_to_approval approves pending tool approval and rejects when none pending', async () => {
  const empty = makeBridge(makeSnapshot());
  const noneRes = await executeVoiceTool(
    'respond_to_approval',
    {approved: true},
    empty.bridge,
  );

  assert.equal(noneRes.ok, false);

  const withApproval = makeBridge(
    makeSnapshot({
      pendingApproval: {
        id: 'req-1',
        kind: 'tool',
        summary: 'Run command: pnpm test',
      },
    }),
  );

  const okRes = await executeVoiceTool(
    'respond_to_approval',
    {approved: true, remember: true},
    withApproval.bridge,
  );

  assert.equal(okRes.ok, true);
  assert.deepEqual(withApproval.calls[0], {
    fn: 'respondToApproval',
    args: {requestId: 'req-1', approved: true, note: undefined, remember: true},
  });
});

test('navigate_view, control_ui, open_bot, and set_model invoke bridge cleanly', async () => {
  const {bridge, calls} = makeBridge(makeSnapshot());

  await executeVoiceTool(
    'navigate_view',
    {view: 'settings', settings_tab: 'models'},
    bridge,
  );

  await executeVoiceTool(
    'control_ui',
    {action: 'open_browser', url: 'https://example.com'},
    bridge,
  );

  await executeVoiceTool(
    'open_bot',
    {bot: 'research', message: 'Check Linear'},
    bridge,
  );

  await executeVoiceTool('set_model', {model: 'gpt-5', effort: 'high'}, bridge);

  assert.deepEqual(calls, [
    {
      fn: 'navigateView',
      args: {view: 'settings', settingsTab: 'models', projectId: undefined},
    },
    {
      fn: 'controlUi',
      args: {
        action: 'open_browser',
        url: 'https://example.com',
        path: undefined,
        panelTab: undefined,
      },
    },
    {
      fn: 'openBot',
      args: {botId: 'b1', message: 'Check Linear'},
    },
    {
      fn: 'setModel',
      args: {modelId: 'm2', effort: 'high'},
    },
  ]);
});
