import assert from 'node:assert/strict';
import {rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';

import type {CoreEvent} from '@n8n-loop/protocol';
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

test('run_script returns raw text from fs.read, structured matches from fs.search, and supports fs.edit/multiEdit/write/sh', async () => {
  const {dir, sandbox} = tempSandbox();
  await sandbox.writeFile('hello.txt', 'alpha\nbeta\ngamma\n');

  let step = 0;
  const model = new MockLanguageModelV4({
    doStream: async () =>
      step++ === 0
        ? callsStep([
            'run_script',
            {
              title: 'full coding workflow',
              code: `
                const raw = await fs.read('hello.txt');
                const numbered = await fs.read('hello.txt', {lineNumbers: true, offset: 2, limit: 1});
                const matches = await fs.search('beta', '.');
                const editMsg = await fs.edit('hello.txt', 'beta', 'BETA');
                const multiMsg = await fs.multiEdit('hello.txt', [
                  {old_string: 'alpha', new_string: 'ALPHA'},
                  {old_string: 'gamma', new_string: 'GAMMA'},
                ]);
                await fs.write('created.txt', 'new-file');
                const cmd = await sh('cat hello.txt');
                return {raw, numbered, matches, editMsg, multiMsg, cmd};
              `,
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
    policy: 'yolo',
    watchWorkspace: false,
    loadTools: async () => ({
      tools: {run_script: runScriptTool()},
    }),
    onEvent: ev => {
      if (ev.type === 'tool.finished' && ev.callId === 'c1') {
        toolOk = ev.ok;
        toolOut = ev.output ?? '';
      }
    },
  });

  try {
    await session.run('Run workflow');
    assert.equal(toolOk, true);
    const parsed = JSON.parse(toolOut) as {
      result: {
        raw: string;
        numbered: string;
        matches: Array<{path: string; line: number; text: string}>;
        editMsg: string;
        multiMsg: string;
        cmd: {ok: boolean; exitCode: number; output: string};
      };
    };

    assert.equal(parsed.result.raw, 'alpha\nbeta\ngamma\n');
    assert.equal(parsed.result.numbered, '2|beta');
    assert.equal(parsed.result.matches.length, 1);
    assert.equal(parsed.result.matches[0]?.path, 'hello.txt');
    assert.equal(parsed.result.matches[0]?.line, 2);
    assert.equal(parsed.result.matches[0]?.text, 'beta');
    assert.match(parsed.result.editMsg, /Edited hello\.txt/);
    assert.match(parsed.result.multiMsg, /Edited hello\.txt/);
    assert.equal(parsed.result.cmd.ok, true);
    assert.equal(parsed.result.cmd.exitCode, 0);
    assert.match(parsed.result.cmd.output, /ALPHA\nBETA\nGAMMA/);
    assert.equal(await sandbox.readFile('created.txt'), 'new-file');
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('run_script blocks fs.edit and sh under read-only policy', async () => {
  const {dir, sandbox} = tempSandbox();
  await sandbox.writeFile('a.txt', 'hello');
  let step = 0;
  const model = new MockLanguageModelV4({
    doStream: async () =>
      step++ === 0
        ? callsStep([
            'run_script',
            {
              title: 'try write in read-only',
              code: 'return await fs.edit("a.txt", "hello", "world");',
            },
            'c1',
          ])
        : textStep('done'),
  });

  let toolOk: boolean | undefined;
  const session = new Session({
    model,
    sandbox,
    policy: 'read-only',
    watchWorkspace: false,
    loadTools: async () => ({
      tools: {run_script: runScriptTool()},
    }),
    onEvent: ev => {
      if (ev.type === 'tool.finished' && ev.callId === 'c1') toolOk = ev.ok;
    },
  });

  try {
    await session.run('Edit a.txt');
    assert.equal(toolOk, false);
    assert.equal(await sandbox.readFile('a.txt'), 'hello');
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('run_script returns partial logs on timeout, spills large outputs, and supports background scripts', async () => {
  const {dir, sandbox} = tempSandbox();
  const ns = makeNamespace(() => {});
  ns.ready = () => new Promise<void>(() => {});
  const tool = runScriptTool({namespaces: [ns]});
  const ctx = {
    sandbox,
    signal: new AbortController().signal,
    callId: 'script_test_call',
    onOutput: () => {},
  };

  try {
    // 1. Timeout returns partial logs instead of failing
    const timeoutRes = await tool.run(
      {
        title: 'slow script',
        timeout_ms: 1000,
        code: `
          log('step 1 done');
          await demo.read_item({id: 'private'});
          return 'never';
        `,
      },
      ctx,
    );

    assert.equal(timeoutRes.ok, true);
    const tParsed = JSON.parse(timeoutRes.output) as {
      timedOut: boolean;
      logs: string[];
    };

    assert.deepEqual(timeoutRes.meta?.scriptSteps, [
      {tool: 'call_tool', subject: 'demo.read_item', status: 'running'},
    ]);

    assert.equal(tParsed.timedOut, true);
    assert.deepEqual(tParsed.logs, ['step 1 done']);

    // 2. Large output spills to disk
    const bigRes = await tool.run(
      {
        title: 'big output',
        code: 'return "x".repeat(30000);',
      },
      ctx,
    );

    assert.equal(bigRes.ok, true);
    assert.match(bigRes.output, /All of it is saved at /);

    // 3. Background script + bg.wait
    const bgStart = await tool.run(
      {
        title: 'bg job',
        background: true,
        code: `
          log('working');
          await new Promise(r => setTimeout(r, 50));
          return {answer: 42};
        `,
      },
      ctx,
    );

    assert.equal(bgStart.ok, true);
    const {scriptId} = JSON.parse(bgStart.output) as {scriptId: string};
    assert.ok(scriptId.startsWith('scr_'));

    const bgWait = await tool.run(
      {
        title: 'wait bg',
        code: `return await bg.wait(${JSON.stringify(scriptId)}, 5000);`,
      },
      ctx,
    );

    assert.equal(bgWait.ok, true);
    const waited = JSON.parse(bgWait.output) as {
      result: {status: string; result: {answer: number}; logs: string[]};
    };

    assert.equal(waited.result.status, 'completed');
    assert.equal(waited.result.result.answer, 42);
    assert.deepEqual(waited.result.logs, ['working']);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('run_script records fileEdits on tool.finished for fs.edit, fs.multiEdit, fs.write, and partial failures', async () => {
  const {dir, sandbox} = tempSandbox();
  await sandbox.writeFile('a.txt', 'alpha\nbeta\n');

  let step = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => {
      step++;

      if (step === 1) {
        return callsStep([
          'run_script',
          {
            title: 'edit files',
            code: `
              await fs.edit('a.txt', 'alpha', 'ALPHA');
              await fs.multiEdit('a.txt', [
                {old_string: 'beta', new_string: 'BETA\\nGAMMA'},
              ]);
              await fs.write('b.txt', 'line1\\nline2\\n');
              return 'ok';
            `,
          },
          'c1',
        ]);
      }

      if (step === 2) {
        return callsStep([
          'run_script',
          {
            title: 'partial edit then error',
            code: `
              await fs.edit('a.txt', 'ALPHA', 'ALPHA2');
              throw new Error('boom');
            `,
          },
          'c2',
        ]);
      }

      return textStep('done');
    },
  });

  const finished = new Map<
    string,
    Extract<CoreEvent, {type: 'tool.finished'}>
  >();

  const session = new Session({
    model,
    sandbox,
    policy: 'yolo',
    watchWorkspace: false,
    loadTools: async () => ({
      tools: {run_script: runScriptTool()},
    }),
    onEvent: ev => {
      if (ev.type === 'tool.finished') finished.set(ev.callId, ev);
    },
  });

  try {
    await session.run('Edit files in script mode');

    const f1 = finished.get('c1');
    assert.ok(f1 && f1.ok);
    assert.deepEqual(f1.fileEdits, [
      {kind: 'edit', path: 'a.txt', oldString: 'alpha', newString: 'ALPHA'},
      {
        kind: 'edit',
        path: 'a.txt',
        oldString: 'beta',
        newString: 'BETA\nGAMMA',
      },
      {kind: 'write', path: 'b.txt', lines: 2},
    ]);

    const f2 = finished.get('c2');
    assert.ok(f2 && !f2.ok);
    assert.deepEqual(f2.fileEdits, [
      {kind: 'edit', path: 'a.txt', oldString: 'ALPHA', newString: 'ALPHA2'},
    ]);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('run_script supports fs.readImage, hints on fs.read of an image, and forwards catalog tool images', async () => {
  const {dir, sandbox} = tempSandbox();
  // Minimal valid 1x1 PNG header + bytes
  const pngBytes = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex',
  );

  writeFileSync(path.join(dir, 'pixel.png'), pngBytes);

  const imgNs: ToolNamespace = {
    name: 'shots',
    summary: 'Screenshots',
    tools: {
      snap: toolFromDef({
        description: 'Take a screenshot',
        readOnly: true,
        schema: z.object({}),
        async run() {
          return {
            ...ok('captured', 'Captured'),
            images: [{data: new Uint8Array(pngBytes), mediaType: 'image/png'}],
          };
        },
      }),
    },
  };

  let step = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => {
      step++;

      if (step === 1) {
        return callsStep([
          'run_script',
          {
            title: 'view images',
            code: `
              let readHint = '';
              try {
                await fs.read('pixel.png');
              } catch (err) {
                readHint = err.message;
              }
              const img = await fs.readImage('pixel.png');
              const snap = await shots.snap({});
              return {readHint, img, snap};
            `,
          },
          'c1',
        ]);
      }

      return textStep('done');
    },
  });

  const savedImages: Array<{mediaType: string; bytes: number}> = [];
  let finishedOut = '';

  const session = new Session({
    model,
    sandbox,
    policy: 'yolo',
    watchWorkspace: false,
    modelInputs: {image: true, pdf: false},
    readAttachment: async () => new Uint8Array(pngBytes),
    saveImage: async img => {
      savedImages.push({mediaType: img.mediaType, bytes: img.data.byteLength});

      return {id: `img-${savedImages.length}`, mediaType: img.mediaType};
    },
    loadTools: async () => ({
      omitBuiltins: true,
      tools: {run_script: runScriptTool({namespaces: [imgNs]})},
      deferred: [imgNs],
    }),
    onEvent: ev => {
      if (ev.type === 'tool.finished' && ev.callId === 'c1') {
        finishedOut = ev.output ?? '';
      }
    },
  });

  try {
    await session.run('Inspect the image');
    const parsed = JSON.parse(finishedOut) as {
      result: {
        readHint: string;
        img: {path: string; mediaType: string; bytes: number};
        snap: string;
      };
    };

    assert.match(parsed.result.readHint, /fs\.readImage/);
    assert.equal(parsed.result.img.path, 'pixel.png');
    assert.equal(parsed.result.img.mediaType, 'image/png');
    assert.equal(parsed.result.img.bytes, pngBytes.byteLength);
    assert.equal(parsed.result.snap, 'captured');
    assert.equal(savedImages.length, 2);
    assert.equal(savedImages[0]?.mediaType, 'image/png');
    assert.equal(savedImages[1]?.mediaType, 'image/png');
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('run_script sh() strips exit-code footer, reports ok=false on non-zero exit, fs.list returns workspace-relative paths and [] when empty, and errors include line numbers', async () => {
  const {dir, sandbox} = tempSandbox();
  await sandbox.writeFile('sub/nested.txt', 'hello-nested');
  let step = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => {
      step++;

      if (step === 1) {
        return callsStep([
          'run_script',
          {
            title: 'check sh and fs.list',
            code: `
              const jsonRes = await sh('node -e "process.stdout.write(JSON.stringify({a:1}))"');
              const parsed = JSON.parse(jsonRes.output);
              const emptyRes = await sh('true');
              const failRes = await sh('echo boom && exit 2');
              const noFiles = await fs.list('.', '*.nonexistent');
              const subFiles = await fs.list('sub');
              const nestedText = await fs.read(subFiles[0]);
              return {jsonRes, parsed, emptyRes, failRes, noFiles, subFiles, nestedText};
            `,
          },
          'c1',
        ]);
      }

      if (step === 2) {
        return callsStep([
          'run_script',
          {
            title: 'throw on line 3',
            code: `const x = 1;
const y = 2;
const z = null.foo;`,
          },
          'c2',
        ]);
      }

      return textStep('done');
    },
  });

  const outputs = new Map<string, {ok: boolean; output: string}>();
  const session = new Session({
    model,
    sandbox,
    policy: 'yolo',
    watchWorkspace: false,
    loadTools: async () => ({
      tools: {run_script: runScriptTool()},
    }),
    onEvent: ev => {
      if (ev.type === 'tool.finished') {
        outputs.set(ev.callId, {ok: ev.ok, output: ev.output ?? ''});
      }
    },
  });

  try {
    await session.run('Check sh and errors');
    const c1 = outputs.get('c1');
    assert.equal(c1?.ok, true, c1?.output);
    const p1 = JSON.parse(c1!.output) as {
      result: {
        jsonRes: {ok: boolean; exitCode: number; output: string};
        parsed: {a: number};
        emptyRes: {ok: boolean; exitCode: number; output: string};
        failRes: {ok: boolean; exitCode: number; output: string};
        noFiles: string[];
        subFiles: string[];
        nestedText: string;
      };
    };

    assert.equal(p1.result.jsonRes.ok, true);
    assert.equal(p1.result.jsonRes.exitCode, 0);
    assert.equal(p1.result.jsonRes.output, '{"a":1}');
    assert.deepEqual(p1.result.parsed, {a: 1});
    assert.equal(p1.result.emptyRes.ok, true);
    assert.equal(p1.result.emptyRes.output, '');
    assert.equal(p1.result.failRes.ok, false);
    assert.equal(p1.result.failRes.exitCode, 2);
    assert.equal(p1.result.failRes.output.trim(), 'boom');
    assert.deepEqual(p1.result.noFiles, []);
    assert.deepEqual(p1.result.subFiles, ['sub/nested.txt']);
    assert.equal(p1.result.nestedText, 'hello-nested');

    const c2 = outputs.get('c2');
    assert.equal(c2?.ok, false);
    assert.match(c2!.output, /at line 3:/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('run_script traces parallel calls in start order without exposing file or catalog data', async () => {
  const {dir, sandbox} = tempSandbox();
  const tool = runScriptTool({namespaces: [makeNamespace(() => {})]});
  const ctx = {
    sandbox,
    signal: new AbortController().signal,
    onOutput: () => {},
    authorizeTool: async () => ({}),
  };

  try {
    const res = await tool.run(
      {
        title: 'parallel operations',
        code: `
        await fs.write('data.txt', 'private'.repeat(10000));
        await Promise.all([
          sh('printf boom; exit 2'),
          demo.read_item({id: 'private'}),
          fs.read('data.txt'),
        ]);
        await fs.edit('data.txt', 'private', 'secret', {replaceAll: true});
        return 'done';
      `,
      },
      ctx,
    );

    assert.equal(res.ok, true, res.output);
    assert.deepEqual(res.meta?.scriptSteps, [
      {tool: 'write_file', subject: 'data.txt', status: 'ok'},
      {
        tool: 'run_command',
        subject: 'printf boom; exit 2',
        status: 'error',
        exitCode: 2,
        output: 'boom',
      },
      {tool: 'call_tool', subject: 'demo.read_item', status: 'ok'},
      {tool: 'read_file', subject: 'data.txt', status: 'ok', count: 1},
      {tool: 'edit_file', subject: 'data.txt', status: 'ok'},
    ]);

    assert.equal(res.meta?.fileEdits?.length, 2);
    assert.doesNotMatch(res.output, /scriptSteps|private|boom/);

    const failure = await tool.run(
      {
        title: 'partial failure',
        code: "await fs.write('new.txt', 'ok'); await fs.read('missing.txt');",
      },
      ctx,
    );

    assert.equal(failure.ok, false);
    assert.equal(failure.meta?.fileEdits?.length, 1);
    assert.deepEqual(failure.meta?.scriptSteps, [
      {tool: 'write_file', subject: 'new.txt', status: 'ok'},
      {tool: 'read_file', subject: 'missing.txt', status: 'error'},
    ]);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('run_script caps traces without limiting script execution', async () => {
  const {dir, sandbox} = tempSandbox();

  try {
    const res = await runScriptTool().run(
      {
        title: 'many operations',
        code: `
        const result = await sh('printf %05000d 1');
        for (let i = 0; i < 100; i++) {
          await call('missing', 'x'.repeat(1000)).catch(() => {});
        }
        return result.output.length;
      `,
      },
      {
        sandbox,
        signal: new AbortController().signal,
        onOutput: () => {},
        authorizeTool: async () => ({}),
      },
    );

    assert.equal(res.ok, true, res.output);
    assert.equal(JSON.parse(res.output).result, 5000);
    assert.equal(res.meta?.scriptSteps?.length, 64);
    assert.equal(res.meta?.scriptSteps?.[0]?.output?.length, 2000);
    assert.equal(res.meta?.scriptSteps?.[1]?.subject.length, 256);
    assert.equal(res.meta?.scriptSteps?.[1]?.status, 'error');
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
