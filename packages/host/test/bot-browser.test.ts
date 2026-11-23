import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {test} from 'node:test';

import type {Tool, ToolNamespace} from '@n8n-loop/core';
import type {ApprovalPolicy} from '@n8n-loop/protocol';
import type {BotAccess} from '@n8n-loop/protocol/host-api/bots';

import {botGate} from '../src/bots/bot-gate.ts';
import type {StoredBot} from '../src/bots/bots.ts';
import {browserTools} from '../src/browser.ts';
import type {BrowserControl} from '../src/env.ts';

const page = {url: 'https://example.com/', title: 'Example'};

const browser: BrowserControl = {
  open: async () => page,
  read: async () => ({page, text: 'Hello'}),
  click: async () => page,
  type: async () => page,
  go: async () => page,
  evaluate: async () => '1',
  screenshot: async () => null,
};

const [namespace] = browserTools({browser, threadDir: tmpdir()}).deferred ?? [];
const tools = (namespace as ToolNamespace).tools;

const INPUTS: Record<string, unknown> = {
  browser_open: {url: 'https://example.com/'},
  browser_navigate: {action: 'back'},
  browser_read: {},
  browser_screenshot: {},
  browser_click: {target: '1'},
  browser_type: {target: '1', text: 'hi'},
  browser_eval: {script: 'document.title'},
};

const READS = [
  'browser_open',
  'browser_navigate',
  'browser_read',
  'browser_screenshot',
];

const CHANGES = ['browser_click', 'browser_type', 'browser_eval'];

/** The tool's own gate under a thread's policy, as the approval flow asks for it. */
async function ownGate(name: string, policy: ApprovalPolicy) {
  const t: Tool | undefined = tools[name];
  assert.ok(t?.spec.parse && t.policy.approval, name);
  const parsed = t.spec.parse(INPUTS[name]);
  assert.ok(parsed.ok, name);

  const gate = await t.policy.approval(parsed.input, {
    policy,
    workspace: {} as never,
    signal: new AbortController().signal,
  });

  assert.ok(gate);

  return gate;
}

const noModel = {
  settings: {smallModel: undefined, modelFor: () => null},
  catalog: {},
} as unknown as Parameters<typeof botGate>[0];

const call = {
  sessionId: 's',
  callId: 'c',
  toolName: 'call_tool',
  input: {},
  signal: new AbortController().signal,
};

/** What a bot's call comes to: the tool's own gate under the bot's policy, then the bot's access to the browser. */
async function botDecides(
  name: string,
  access: BotAccess | undefined,
  policy: ApprovalPolicy = 'ask',
) {
  const bot = {
    name: 'Scout',
    ...(access && {access: {browser: access}}),
  } as StoredBot;

  const {gate} = botGate(noModel, () => bot);
  assert.ok(gate);

  return gate(call, await ownGate(name, policy));
}

test('opening, going to and reading pages are reads; clicking, typing and scripts are changes', async () => {
  for (const name of READS)
    assert.equal((await ownGate(name, 'ask')).readOnly, true, name);
  for (const name of CHANGES)
    assert.equal((await ownGate(name, 'ask')).readOnly, false, name);
});

test('a bot opens a page without asking, whatever its access to the browser', async () => {
  for (const access of [undefined, 'read', 'ask', 'auto'] as const)
    for (const name of READS)
      assert.equal(
        (await botDecides(name, access))?.decision,
        'allow',
        `${name} under ${access ?? 'no setting'}`,
      );
});

test('a bot clicking asks under ask access, even under a loose policy', async () => {
  for (const name of CHANGES)
    assert.equal((await botDecides(name, 'ask', 'yolo'))?.decision, 'ask');
});

test('a bot clicking goes ahead under auto access, and when it has no setting, even under an asking policy', async () => {
  for (const name of CHANGES) {
    assert.equal((await botDecides(name, 'auto', 'ask'))?.decision, 'allow');
    assert.equal((await botDecides(name, undefined, 'ask'))?.decision, 'allow');
  }
});

test('a bot clicking is refused under read access, with a reason the bot can pass on', async () => {
  const gate = await botDecides('browser_click', 'read', 'yolo');
  assert.equal(gate?.decision, 'deny');
  assert.match(gate?.refusal ?? '', /only open and read pages in the browser/);
});

test('in a normal thread, reads skip the question under every policy but read-only, and changes follow the policy', async () => {
  for (const name of READS) {
    for (const policy of ['ask', 'auto', 'yolo'] as const)
      assert.equal((await ownGate(name, policy)).decision, 'allow');
    assert.equal((await ownGate(name, 'read-only')).decision, 'ask');
  }

  assert.equal((await ownGate('browser_click', 'ask')).decision, 'ask');
  assert.equal((await ownGate('browser_click', 'auto')).decision, 'allow');
  assert.equal((await ownGate('browser_click', 'read-only')).decision, 'deny');
});
