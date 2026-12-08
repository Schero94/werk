/// <reference lib="dom" />
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  getSendKey,
  isSendKey,
  sendKeyLabel,
  setSendKey,
} from '../src/renderer/src/lib/send-key.ts';

test('send key defaults to enter and persists choices', async t => {
  const saved = new Map<string, string>();
  let blocked = false;
  const storage = {
    getItem: (key: string) => {
      if (blocked) throw new Error('blocked');

      return saved.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      if (blocked) throw new Error('blocked');
      saved.set(key, value);
    },
  };

  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
  });

  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });

  await t.test('defaults to enter when unset or invalid', () => {
    assert.equal(getSendKey(), 'enter');
    saved.set('rokura:send-key', 'bogus');
    assert.equal(getSendKey(), 'enter');
    assert.equal(isSendKey('enter'), true);
    assert.equal(isSendKey('mod-enter'), true);
    assert.equal(isSendKey('bogus'), false);
  });

  await t.test('persists explicit choices', () => {
    setSendKey('mod-enter');
    assert.equal(getSendKey(), 'mod-enter');
    assert.equal(saved.get('rokura:send-key'), 'mod-enter');

    setSendKey('enter');
    assert.equal(getSendKey(), 'enter');
    assert.equal(saved.get('rokura:send-key'), 'enter');
  });

  await t.test('keeps session choice when storage is unavailable', () => {
    blocked = true;
    setSendKey('mod-enter');
    assert.equal(getSendKey(), 'mod-enter');
    blocked = false;
  });

  await t.test('returns human-readable labels', () => {
    assert.equal(sendKeyLabel('enter'), 'Enter');
    assert.match(sendKeyLabel('mod-enter'), /^(⌘Enter|Ctrl\+Enter)$/);
  });
});
