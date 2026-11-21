import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {test} from 'node:test';

import type {Tool, ToolNamespace} from '@n8n-loop/core';

import {browserTools, diffPageText} from '../src/browser.ts';
import type {BrowserControl, BrowserPage} from '../src/env.ts';

const defaultPage: BrowserPage = {
  url: 'https://example.com/',
  title: 'Example',
};

/** A browser that records what the tools asked of it and lets tests vary the current page text. */
function fakeBrowser(initial?: {page?: BrowserPage; text?: string}) {
  const calls: unknown[][] = [];
  const state = {
    page: initial?.page ?? defaultPage,
    text: initial?.text ?? 'Hello\n[1] button "Go"',
  };

  const browser: BrowserControl = {
    open: async url => (calls.push(['open', url]), state.page),
    read: async () => ({page: state.page, text: state.text}),
    click: async target => (calls.push(['click', target]), state.page),
    type: async (target, text, submit) => (
      calls.push(['type', target, text, submit]),
      state.page
    ),
    go: async where => (calls.push(['go', where]), state.page),
    evaluate: async script => (calls.push(['eval', script]), '1'),
    screenshot: async () => null,
  };

  return {browser, calls, state};
}

function getTools(browser: BrowserControl): Record<string, Tool> {
  const ns = browserTools({browser, threadDir: tmpdir()})
    .deferred?.[0] as ToolNamespace;

  return ns.tools;
}

function tool(browser: BrowserControl, name: string): Tool {
  const found = getTools(browser)[name];
  assert.ok(found, name);

  return found;
}

const parse = (t: Tool, input: unknown) => {
  assert.ok(t.spec.parse);

  return t.spec.parse(input);
};

const runTool = async (t: Tool | undefined, input: unknown) => {
  assert.ok(t, 'tool must exist');
  const parsed = parse(t, input);
  assert.ok(parsed.ok, (parsed as {error?: string}).error);

  return t.run(parsed.input, {} as never);
};

const outputText = (res: Awaited<ReturnType<Tool['run']>>): string =>
  (res as {output?: string}).output ?? JSON.stringify(res);

test('browser_click and browser_type take ref, or a number, as target', () => {
  const {browser} = fakeBrowser();
  const click = tool(browser, 'browser_click');
  const type = tool(browser, 'browser_type');

  assert.deepEqual(parse(click, {ref: 22}), {ok: true, input: {target: '22'}});
  assert.deepEqual(parse(click, {target: 7}), {ok: true, input: {target: '7'}});
  assert.deepEqual(parse(click, {target: '#go'}), {
    ok: true,
    input: {target: '#go'},
  });

  assert.deepEqual(parse(type, {ref: '3', text: 'hi', submit: true}), {
    ok: true,
    input: {target: '3', text: 'hi', submit: true},
  });

  const missing = parse(click, {});

  assert.equal(missing.ok, false);
  assert.match(
    (missing as {error: string}).error,
    /target is required: a ref number from browser_read/,
  );
});

test('browser_click and browser_type advertise target, not ref', () => {
  const {browser} = fakeBrowser();
  const schema = tool(browser, 'browser_click').spec.jsonSchema as {
    properties: Record<string, unknown>;
    required: string[];
  };

  assert.deepEqual(Object.keys(schema.properties), ['target']);
  assert.deepEqual(schema.required, ['target']);
});

test('browser_navigate goes back with action, or opens a url, and returns page text', async () => {
  const {browser, calls, state} = fakeBrowser({
    text: '# Welcome\n[1] link "Docs"',
  });

  const navigate = tool(browser, 'browser_navigate');

  const backRes = await runTool(navigate, {action: 'back'});
  state.text = '# Other\n[2] button "Save"';
  const urlRes = await runTool(navigate, {url: 'example.com'});

  assert.deepEqual(calls, [
    ['go', 'back'],
    ['open', 'example.com'],
  ]);

  assert.match(outputText(backRes), /# Welcome/);
  assert.match(outputText(urlRes), /# Other/);

  for (const bad of [{}, {action: 'back', url: 'example.com'}]) {
    const parsed = parse(navigate, bad);
    assert.equal(parsed.ok, false);
    assert.match(
      (parsed as {error: string}).error,
      /Pass either action \(back, forward or reload\) or url/,
    );
  }
});

test('actions return full text on open, then diffs or no-change on same URL, and full on URL change', async () => {
  const lines = [
    '# Dashboard',
    'Section A',
    'Section B',
    'Section C',
    '[1] checkbox "Alerts" (unchecked)',
    'Section D',
    'Section E',
    'Section F',
  ];

  const {browser, state} = fakeBrowser({text: lines.join('\n')});
  const tools = getTools(browser);

  // 1. Open returns the full page.
  const opened = outputText(
    await runTool(tools.browser_open, {url: 'https://example.com/'}),
  );

  assert.match(opened, /Example — https:\/\/example\.com\//);
  assert.match(opened, /Section A/);
  assert.match(opened, /\[1\] checkbox "Alerts" \(unchecked\)/);

  // 2. Click that changes one line returns a compact diff.
  state.text = lines
    .map(l =>
      l.includes('(unchecked)') ? '[1] checkbox "Alerts" (checked)' : l,
    )
    .join('\n');

  const clicked = outputText(await runTool(tools.browser_click, {target: '1'}));
  assert.match(clicked, /Changes since last read:/);
  assert.match(clicked, /- \[1\] checkbox "Alerts" \(unchecked\)/);
  assert.match(clicked, /\+ \[1\] checkbox "Alerts" \(checked\)/);
  assert.doesNotMatch(clicked, /Section A/);

  // 3. Click with no change says so.
  const noop = outputText(await runTool(tools.browser_click, {target: '1'}));
  assert.match(noop, /\(No change on the page\.\)/);

  // 4. browser_read with full: true returns the whole page even when unchanged.
  const full = outputText(await runTool(tools.browser_read, {full: true}));
  assert.match(full, /Section A/);
  assert.match(full, /Section F/);

  // 5. Navigating via click to a new URL returns the full new page.
  state.page = {url: 'https://example.com/next', title: 'Next'};
  state.text = '# Next page\n[2] button "Done"';
  const moved = outputText(await runTool(tools.browser_click, {target: '1'}));
  assert.match(moved, /Next — https:\/\/example\.com\/next/);
  assert.match(moved, /# Next page/);
  assert.doesNotMatch(moved, /Changes since last read:/);
});

test('diffPageText falls back to null when more than 40% of lines change', () => {
  const before = ['a', 'b', 'c', 'd', 'e'].join('\n');
  const after = ['a', 'x', 'y', 'z', 'e'].join('\n');
  assert.equal(diffPageText(before, after), null);

  const small = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].join('\n');
  const smallAfter = ['a', 'b', 'c', 'd', 'E', 'f', 'g', 'h', 'i', 'j'].join(
    '\n',
  );

  const diff = diffPageText(small, smallAfter);
  assert.ok(diff !== null);
  assert.match(diff, /- e/);
  assert.match(diff, /\+ E/);
});

test('browser_eval without a script says script is required, with an example', () => {
  const {browser} = fakeBrowser();
  const evaluate = tool(browser, 'browser_eval');

  for (const bad of [{}, {script: ''}]) {
    const parsed = parse(evaluate, bad);
    assert.equal(parsed.ok, false);
    assert.match(
      (parsed as {error: string}).error,
      /script is required: .*e\.g\. script set to document\.title/,
    );
  }
});

test('browser_screenshot with nothing captured says to open a page', async () => {
  const {browser} = fakeBrowser();
  const shot = tool(browser, 'browser_screenshot');
  const result = await shot.run({}, {} as never);

  assert.match(JSON.stringify(result), /Nothing to capture/);
});

test('the browser section tells the model to use target and mentions direct URLs and diffs', () => {
  const {browser} = fakeBrowser();
  const {sections} = browserTools({browser, threadDir: tmpdir()});
  const body = sections?.[0]?.body ?? '';

  assert.match(body, /with target set to a ref number/);
  assert.doesNotMatch(body, /by ref\b/);
  assert.match(body, /full: true/);
  assert.match(body, /direct URL/);
});
