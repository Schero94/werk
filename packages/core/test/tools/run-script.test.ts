import assert from 'node:assert/strict';
import {rmSync} from 'node:fs';
import {test} from 'node:test';

import {MockLanguageModelV4} from 'ai/test';
import {z} from 'zod';

import {
  ok,
  toolFromDef,
} from '../../src/control/capabilities/tools/define-tool.ts';
import {runScriptTool} from '../../src/control/capabilities/tools/run-script.ts';
import type {ToolNamespace} from '../../src/control/capabilities/tools/tool-catalog.ts';
import {Session} from '../../src/control/loop/session.ts';
import {decideMcp} from '../../src/control/policy/approval-policy.ts';
import {callsStep, tempSandbox, textStep} from '../helpers.ts';

function makeNamespace(onMutate: () => void): ToolNamespace {
  return {
    name: 'demo',
    summary: 'Demo MCP namespace',
    tools: {
      read_item: toolFromDef({
        description: 'Read an item',
        readOnly: true,
        schema: z.object({id: z.string()}),
        async run({id}) {
          return ok(JSON.stringify({id, ok: true}), `Read ${id}`);
        },
      }),
      delete_item: toolFromDef({
        description: 'Delete an item',
        readOnly: false,
        schema: z.object({id: z.string()}),
        async approval(input, ctx) {
          const decision = decideMcp(ctx.policy, false, ctx.parentPolicy);
          if (decision === 'allow') return null;

          return {
            decision,
            action: {
              kind: 'mcp',
              server: 'demo',
              tool: 'delete_item',
              input,
            },
          };
        },
        async run({id}) {
          onMutate();

          return ok(JSON.stringify({deleted: id}), `Deleted ${id}`);
        },
      }),
    },
  };
}

test('run_script enforces ApprovalFlow for gated catalog tools (reject blocks execution)', async () => {
  const {dir, sandbox} = tempSandbox();
  let mutated = 0;
  const ns = makeNamespace(() => mutated++);
  let step = 0;
  const model = new MockLanguageModelV4({
    doStream: async () =>
      step++ === 0
        ? callsStep([
            'run_script',
            {
              title: 'delete item',
              code: 'return await demo.delete_item({id: "42"});',
            },
            'c1',
          ])
        : textStep('done'),
  });

  const approvals: string[] = [];
  let toolOk: boolean | undefined;
  let toolOut = '';
  const session = new Session({
    model,
    sandbox,
    policy: 'ask',
    watchWorkspace: false,
    loadTools: async () => ({
      tools: {run_script: runScriptTool({namespaces: [ns]})},
      deferred: [ns],
    }),
    onEvent: ev => {
      if (ev.type === 'approval.request') {
        approvals.push(ev.action.kind);
        void session.handle({
          type: 'approval.respond',
          requestId: ev.requestId,
          decision: 'reject',
          note: 'nope',
        });
      } else if (ev.type === 'tool.finished' && ev.callId === 'c1') {
        toolOk = ev.ok;
        toolOut = ev.output ?? '';
      }
    },
  });

  try {
    await session.run('Delete item 42');
    assert.deepEqual(approvals, ['mcp']);
    assert.equal(mutated, 0);
    assert.equal(toolOk, false);
    assert.match(toolOut, /rejected/i);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('run_script executes gated catalog tool once approved', async () => {
  const {dir, sandbox} = tempSandbox();
  let mutated = 0;
  const ns = makeNamespace(() => mutated++);
  let step = 0;
  const model = new MockLanguageModelV4({
    doStream: async () =>
      step++ === 0
        ? callsStep([
            'run_script',
            {
              title: 'delete item',
              code: 'return await demo.delete_item({id: "42"});',
            },
            'c1',
          ])
        : textStep('done'),
  });

  let toolOk: boolean | undefined;
  let toolOut = '';
  const session = new Session({
    model,
    sandbox,
    policy: 'ask',
    watchWorkspace: false,
    loadTools: async () => ({
      tools: {run_script: runScriptTool({namespaces: [ns]})},
      deferred: [ns],
    }),
    onEvent: ev => {
      if (ev.type === 'approval.request') {
        void session.handle({
          type: 'approval.respond',
          requestId: ev.requestId,
          decision: 'approve',
        });
      } else if (ev.type === 'tool.finished' && ev.callId === 'c1') {
        toolOk = ev.ok;
        toolOut = ev.output ?? '';
      }
    },
  });

  try {
    await session.run('Delete item 42');
    assert.equal(mutated, 1);
    assert.equal(toolOk, true);
    assert.match(toolOut, /"deleted":"42"/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('run_script denies mutating catalog tool under read-only policy without asking', async () => {
  const {dir, sandbox} = tempSandbox();
  let mutated = 0;
  const ns = makeNamespace(() => mutated++);
  let step = 0;
  const model = new MockLanguageModelV4({
    doStream: async () =>
      step++ === 0
        ? callsStep([
            'run_script',
            {
              title: 'delete item',
              code: 'return await demo.delete_item({id: "42"});',
            },
            'c1',
          ])
        : textStep('done'),
  });

  let asked = 0;
  let toolOk: boolean | undefined;
  const session = new Session({
    model,
    sandbox,
    policy: 'read-only',
    watchWorkspace: false,
    loadTools: async () => ({
      tools: {run_script: runScriptTool({namespaces: [ns]})},
      deferred: [ns],
    }),
    onEvent: ev => {
      if (ev.type === 'approval.request') asked++;
      if (ev.type === 'tool.finished' && ev.callId === 'c1') toolOk = ev.ok;
    },
  });

  try {
    await session.run('Delete item 42');
    assert.equal(asked, 0);
    assert.equal(mutated, 0);
    assert.equal(toolOk, false);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('run_script enforces outside-workspace approval on fs.read', async () => {
  const {dir, sandbox} = tempSandbox();
  let step = 0;
  const model = new MockLanguageModelV4({
    doStream: async () =>
      step++ === 0
        ? callsStep([
            'run_script',
            {
              title: 'read outside workspace',
              code: 'return await fs.read("/etc/hosts");',
            },
            'c1',
          ])
        : textStep('done'),
  });

  const approvals: string[] = [];
  let toolOk: boolean | undefined;
  const session = new Session({
    model,
    sandbox,
    policy: 'ask',
    watchWorkspace: false,
    loadTools: async () => ({
      tools: {run_script: runScriptTool()},
    }),
    onEvent: ev => {
      if (ev.type === 'approval.request') {
        approvals.push(ev.action.kind);
        void session.handle({
          type: 'approval.respond',
          requestId: ev.requestId,
          decision: 'reject',
        });
      } else if (ev.type === 'tool.finished' && ev.callId === 'c1') {
        toolOk = ev.ok;
      }
    },
  });

  try {
    await session.run('Read /etc/hosts');
    assert.deepEqual(approvals, ['external']);
    assert.equal(toolOk, false);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('run_script aborts promptly when ctx.signal fires and uses null-prototype globals', async () => {
  const {dir, sandbox} = tempSandbox();
  const tool = runScriptTool();
  const ac = new AbortController();

  try {
    // Verify null-prototype globals
    const protoRes = await tool.run(
      {
        title: 'check prototypes',
        code: 'return {fs: Object.getPrototypeOf(fs) === null, state: Object.getPrototypeOf(state) === null};',
      },
      {sandbox, signal: ac.signal, onOutput: () => {}},
    );

    assert.equal(protoRes.ok, true);
    assert.match(protoRes.output, /"fs":true/);
    assert.match(protoRes.output, /"state":true/);

    // Verify abort signal cancels a pending script
    ac.abort();
    const abortRes = await tool.run(
      {
        title: 'already aborted',
        code: 'return 1;',
      },
      {sandbox, signal: ac.signal, onOutput: () => {}},
    );

    assert.equal(abortRes.ok, false);
    assert.match(abortRes.output, /aborted/i);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
