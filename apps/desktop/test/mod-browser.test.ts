import assert from 'node:assert/strict';
import {test} from 'node:test';

import {openModTab} from '../src/renderer/src/features/mods/mod-browser.ts';

const url = 'http://127.0.0.1:9876/devtools?session=1';

function fixture() {
  const actions: string[] = [];

  return {
    actions,
    tabs: [] as {id: string; url: string}[],
    current: () => true,
    open: async () => {
      actions.push('open');

      return 'new';
    },
    select: (id: string) => {
      actions.push('select ' + id);
    },
    close: (id: string) => {
      actions.push('close ' + id);
    },
    navigate: async (id: string, href: string) => {
      actions.push(id + ' ' + href);
    },
  };
}

test('a mod opens a local tool, then focuses its exact URL without reloading it', async () => {
  const browser = fixture();
  browser.tabs.push({id: 'other', url: url + '2'});
  await openModTab(url, browser);
  browser.tabs.push({id: 'new', url});
  await openModTab(url, browser);
  assert.deepEqual(browser.actions, [
    'open',
    'select new',
    'new ' + url,
    'select new',
  ]);
});

test('rejects file, script, credentialed and non-loopback input before creating a tab', async () => {
  const browser = fixture();

  for (const bad of [
    null,
    {},
    'file:///tmp/a',
    'javascript:void(0)',
    'https://localhost.example',
    'http://user@127.0.0.1',
    'https://example.org',
    'about:blank',
  ]) {
    await assert.rejects(openModTab(bad, browser), /loopback/);
  }

  browser.current = () => false;
  await assert.rejects(openModTab(url, browser), /local thread/);
  assert.deepEqual(browser.actions, []);
});

test('a thread change during tab creation discards the blank tab', async () => {
  const browser = fixture();
  browser.current = () => !browser.actions.length;
  await assert.rejects(openModTab(url, browser), /thread changed/);
  assert.deepEqual(browser.actions, ['open', 'close new']);
});
