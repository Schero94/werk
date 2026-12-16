import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import type {RawToolResult} from '@n8n-loop/mcp';
import {matchLinkPreview} from '@n8n-loop/protocol/host-api/link-preview';

import {LinkPreviews} from '../src/link-preview/link-previews';
import {
  type LinkPreviewMcp,
  mapLinearIssue,
} from '../src/link-preview/resolvers';

const URL_GOV =
  'https://linear.app/n8n/issue/GOV-616/return-the-policy-as-a-nested-object';

// What the Linear MCP's get_issue returns with a field selection (December 2026).
const GOV_616 = {
  id: 'GOV-616',
  title: 'Return the policy as a nested object',
  url: URL_GOV,
  status: 'In Review',
  statusType: 'started',
  priority: {value: 3, name: 'Medium'},
  assignee: 'Tania Silva',
  team: 'Governance & Observability',
  updatedAt: '2026-12-16T16:21:06.127Z',
};

describe('matchLinkPreview', () => {
  test('matches Linear issue links, with or without the slug', () => {
    assert.deepEqual(matchLinkPreview(URL_GOV), {
      source: 'linear',
      key: 'GOV-616',
    });

    assert.deepEqual(matchLinkPreview('https://linear.app/acme/issue/eng-12'), {
      source: 'linear',
      key: 'ENG-12',
    });

    assert.deepEqual(
      matchLinkPreview('https://linear.app/acme/issue/ENG-12/'),
      {source: 'linear', key: 'ENG-12'},
    );

    assert.deepEqual(
      matchLinkPreview('https://linear.app/acme/issue/ENG-12/fix-it?x=1#c'),
      {source: 'linear', key: 'ENG-12'},
    );
  });

  test('leaves every other link alone', () => {
    for (const href of [
      undefined,
      '',
      'http://linear.app/acme/issue/ENG-12',
      'https://linear.app/acme/project/thing-123',
      'https://linear.app/acme/issue/ENG-12/slug/comments',
      'https://linear.app/acme/issue/not-a-key',
      'https://evil.example/linear.app/acme/issue/ENG-12',
      'https://linear.app.evil.example/acme/issue/ENG-12',
      'https://github.com/o/r/issues/1',
      'loop://thread/abc',
      'not a url',
    ])
      assert.equal(matchLinkPreview(href), undefined, String(href));
  });
});

describe('mapLinearIssue', () => {
  const target = {key: 'GOV-616', url: URL_GOV};

  test('maps the current get_issue shape', () => {
    assert.deepEqual(mapLinearIssue(GOV_616, target), {
      kind: 'issue',
      source: 'linear',
      key: 'GOV-616',
      title: 'Return the policy as a nested object',
      url: URL_GOV,
      status: {name: 'In Review', type: 'started'},
      assignee: 'Tania Silva',
      priority: 'Medium',
      team: 'Governance & Observability',
      updatedAt: Date.parse('2026-12-16T16:21:06.127Z'),
    });
  });

  test('reads older nested shapes', () => {
    const preview = mapLinearIssue(
      {
        issue: {
          id: '3a41de47-uuid',
          identifier: 'ENG-9',
          title: 'Old shape',
          state: {name: 'Triage', type: 'triage'},
          assignee: {name: 'Riqwan'},
          team: {name: 'Platform'},
        },
      },
      {key: 'ENG-9', url: 'https://linear.app/a/issue/ENG-9'},
    );

    assert.equal(preview?.key, 'ENG-9');
    assert.equal(preview?.url, 'https://linear.app/a/issue/ENG-9');
    assert.deepEqual(preview?.status, {name: 'Triage', type: 'backlog'});
    assert.equal(preview?.assignee, 'Riqwan');
    assert.equal(preview?.team, 'Platform');
  });

  test('drops what says nothing, and needs a title', () => {
    const preview = mapLinearIssue(
      {title: 'Bare', priority: {value: 0, name: 'No priority'}},
      target,
    );

    assert.deepEqual(preview, {
      kind: 'issue',
      source: 'linear',
      key: 'GOV-616',
      title: 'Bare',
      url: URL_GOV,
    });

    assert.equal(mapLinearIssue({id: 'GOV-616'}, target), undefined);
    assert.equal(mapLinearIssue(null, target), undefined);
  });
});

function fakeMcp(
  respond: (args: Record<string, unknown>) => Promise<RawToolResult>,
  state: string | null = 'connected',
) {
  const calls: Array<{tool: string; args: Record<string, unknown>}> = [];
  const mcp = {
    server: (name: string) =>
      name === 'linear' && state ? {name, state} : undefined,
    callToolRaw: (
      _server: string,
      tool: string,
      args: Record<string, unknown>,
    ) => {
      calls.push({tool, args});

      return respond(args);
    },
  } as unknown as LinkPreviewMcp;

  return {mcp, calls};
}

const ok = (body: unknown): Promise<RawToolResult> =>
  Promise.resolve({ok: true, text: JSON.stringify(body)});

describe('LinkPreviews', () => {
  test('reads the issue from get_issue with just the fields the card shows', async () => {
    const {mcp, calls} = fakeMcp(() => ok(GOV_616));
    const result = await new LinkPreviews(() => mcp).get(URL_GOV);

    assert.equal(result.state, 'ok');
    assert.equal(result.state === 'ok' && result.preview.title, GOV_616.title);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.tool, 'get_issue');
    assert.equal(calls[0]?.args.id, 'GOV-616');
    assert.ok(Array.isArray(calls[0]?.args.fields));
  });

  test('shows no card when Linear is not set up or is turned off', async () => {
    for (const state of [null, 'disabled']) {
      const {mcp, calls} = fakeMcp(() => ok(GOV_616), state);
      assert.deepEqual(await new LinkPreviews(() => mcp).get(URL_GOV), {
        state: 'unsupported',
      });

      assert.equal(calls.length, 0);
    }

    const {mcp} = fakeMcp(() => ok(GOV_616));
    assert.deepEqual(
      await new LinkPreviews(() => mcp).get('https://example.com/x'),
      {state: 'unsupported'},
    );
  });

  test('asks for sign-in without calling a server that needs it', async () => {
    const {mcp, calls} = fakeMcp(() => ok(GOV_616), 'needs-auth');
    assert.deepEqual(await new LinkPreviews(() => mcp).get(URL_GOV), {
      state: 'needs-auth',
      source: 'linear',
      key: 'GOV-616',
    });

    assert.equal(calls.length, 0);
  });

  test('tells a missing issue from a failure', async () => {
    const missing = fakeMcp(() =>
      Promise.resolve({
        ok: false,
        text: '',
        error: 'Could not find referenced Issue.',
      }),
    );

    assert.equal(
      (await new LinkPreviews(() => missing.mcp).get(URL_GOV)).state,
      'not-found',
    );

    const lostSignIn = fakeMcp(() =>
      Promise.resolve({ok: false, text: '', needsAuth: true}),
    );

    assert.equal(
      (await new LinkPreviews(() => lostSignIn.mcp).get(URL_GOV)).state,
      'needs-auth',
    );

    const down = fakeMcp(() =>
      Promise.resolve({ok: false, text: '', error: 'socket hang up'}),
    );

    assert.deepEqual(await new LinkPreviews(() => down.mcp).get(URL_GOV), {
      state: 'error',
      source: 'linear',
      key: 'GOV-616',
      error: 'socket hang up',
    });

    const thrown = fakeMcp(() => Promise.reject(new Error('boom')));
    const result = await new LinkPreviews(() => thrown.mcp).get(URL_GOV);
    assert.equal(result.state === 'error' && result.error, 'boom');
  });

  test('asks again without fields when an older server rejects them', async () => {
    const {mcp, calls} = fakeMcp(args =>
      args.fields
        ? Promise.resolve({
            ok: false,
            text: '',
            error: 'Invalid arguments: unrecognized key "fields"',
          })
        : ok(GOV_616),
    );

    assert.equal((await new LinkPreviews(() => mcp).get(URL_GOV)).state, 'ok');
    assert.equal(calls.length, 2);
    assert.ok(calls[1] && !('fields' in calls[1].args));
  });

  test('keeps answers a few minutes, and failures not at all', async () => {
    let now = 0;
    let fail = true;
    const {mcp, calls} = fakeMcp(() =>
      fail
        ? Promise.resolve({ok: false, text: '', error: 'flaky'})
        : ok(GOV_616),
    );

    const previews = new LinkPreviews(
      () => mcp,
      undefined,
      () => now,
    );

    assert.equal((await previews.get(URL_GOV)).state, 'error');
    fail = false;
    assert.equal((await previews.get(URL_GOV)).state, 'ok');
    // Another link to the same issue, with a different slug, is the same answer.
    assert.equal(
      (await previews.get('https://linear.app/n8n/issue/gov-616')).state,
      'ok',
    );

    assert.equal(calls.length, 2);

    now += 6 * 60_000;
    await previews.get(URL_GOV);
    assert.equal(calls.length, 3);
  });

  test('asks once for the same issue while it loads', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    const {mcp, calls} = fakeMcp(() => gate.then(() => ok(GOV_616)));
    const previews = new LinkPreviews(() => mcp);

    const both = Promise.all([previews.get(URL_GOV), previews.get(URL_GOV)]);
    release();
    const [a, b] = await both;

    assert.equal(calls.length, 1);
    assert.deepEqual(a, b);
  });

  test('a caller that stops waiting leaves the fetch for the others', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    const {mcp, calls} = fakeMcp(() => gate.then(() => ok(GOV_616)));
    const previews = new LinkPreviews(() => mcp);
    const controller = new AbortController();

    const gaveUp = previews.get(URL_GOV, controller.signal);
    const waited = previews.get(URL_GOV);
    controller.abort(new Error('closed'));

    await assert.rejects(gaveUp, /closed/);
    release();
    assert.equal((await waited).state, 'ok');
    assert.equal(calls.length, 1);
  });
});
