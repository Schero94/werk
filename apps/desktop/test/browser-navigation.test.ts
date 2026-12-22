import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mock, test} from 'node:test';

import type {MainWindow} from '../src/main/window.ts';

const url = 'http://localhost:3000/';
const page = Object.assign(new EventEmitter(), {
  setWindowOpenHandler() {},
  isDestroyed: () => false,
  getURL: () => '',
  getTitle: () => '',
  isLoading: () => true,
  navigationHistory: {canGoBack: () => false, canGoForward: () => false},
  loadURL: () => new Promise<void>(() => {}),
});

mock.module('electron', {
  namedExports: {
    session: {
      fromPartition: () => ({
        setPermissionRequestHandler() {},
        getCacheSize: async () => 0,
      }),
    },
    shell: {},
    WebContentsView: class {
      webContents = page;
      getBounds() {
        return {width: 1280};
      }
      setVisible() {}
    },
  },
});

test('navigation timing out is not a failed load, but a main-frame error is', async t => {
  const {AppBrowser} = await import('../src/main/browser.ts');
  const browser = new AppBrowser({push() {}} as unknown as MainWindow);
  const {id} = browser.open('thread');
  t.mock.timers.enable({apis: ['setTimeout']});

  const slow = browser.navigate(id, url);
  t.mock.timers.tick(30_000);
  const tab = await slow;
  assert.equal(tab.loading, true);
  assert.equal(tab.loadFailed, undefined);
  t.mock.method(page, 'getURL', () => url);
  t.mock.method(page, 'isLoading', () => false);
  page.emit('did-stop-loading');
  assert.equal(browser.list()[0]?.url, url);

  const broken = browser.navigate(id, url);
  page.emit('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', url, true);
  assert.equal((await broken).loadFailed, true);
});

test('loopbackOnly blocks non-loopback redirects while allowing loopback redirects', async t => {
  const {AppBrowser} = await import('../src/main/browser.ts');
  const browser = new AppBrowser({push() {}} as unknown as MainWindow);
  const {id} = browser.open('thread');
  t.mock.method(page, 'getURL', () => '');
  t.mock.method(page, 'isLoading', () => false);

  // Direct non-loopback URL is rejected without loading.
  const directExternal = await browser.navigate(id, 'https://example.com/', {
    loopbackOnly: true,
  });

  assert.equal(directExternal.loadFailed, true);

  // External 302 redirect is prevented and marked failed.
  const extRedirect = browser.navigate(id, url, {loopbackOnly: true});
  let prevented = false;
  page.emit(
    'will-redirect',
    {
      url: 'https://example.com/steal',
      isMainFrame: true,
      preventDefault() {
        prevented = true;
      },
    },
    'https://example.com/steal',
    false,
    true,
  );

  assert.equal(prevented, true);
  assert.equal((await extRedirect).loadFailed, true);

  // Subframe external redirect is ignored; main-frame loopback redirect is allowed.
  const localRedirect = browser.navigate(id, url, {loopbackOnly: true});
  let subPrevented = false;
  page.emit(
    'will-redirect',
    {
      url: 'https://cdn.example.com/widget',
      isMainFrame: false,
      preventDefault() {
        subPrevented = true;
      },
    },
    'https://cdn.example.com/widget',
    false,
    false,
  );

  assert.equal(subPrevented, false);

  let localPrevented = false;
  const landed = 'http://127.0.0.1:3000/dashboard';
  page.emit(
    'will-redirect',
    {
      url: landed,
      isMainFrame: true,
      preventDefault() {
        localPrevented = true;
      },
    },
    landed,
    false,
    true,
  );

  assert.equal(localPrevented, false);
  t.mock.method(page, 'getURL', () => landed);
  page.emit('did-stop-loading');
  const ok = await localRedirect;
  assert.equal(ok.loadFailed, undefined);
  assert.equal(ok.url, landed);
});
