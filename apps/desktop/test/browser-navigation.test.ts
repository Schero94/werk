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
