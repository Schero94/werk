/// <reference lib="dom" />
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  applyAccessibility,
  increasedContrast,
  reducedMotion,
  screenReaderEnabled,
  setAccessibility,
  subscribeAccessibility,
} from '../src/renderer/src/lib/accessibility.ts';
import {flash, scrollBehavior} from '../src/renderer/src/lib/motion.ts';
import {
  getWords,
  setWorkingWords,
} from '../src/renderer/src/lib/working-words.ts';

const values = new Map<string, string>();
const attributes = new Map<string, boolean>();
const motion = Object.assign(new EventTarget(), {matches: false});
const contrast = Object.assign(new EventTarget(), {matches: false});
const view = Object.assign(new EventTarget(), {
  matchMedia: (query: string) => (query.includes('motion') ? motion : contrast),
});

const storage = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, value),
};

Object.defineProperties(globalThis, {
  localStorage: {value: storage},
  window: {value: view},
  document: {
    value: {
      documentElement: {toggleAttribute: attributes.set.bind(attributes)},
    },
  },
});

test('Loop follows device changes, then keeps an explicit preference across windows', () => {
  const key = 'rokura:accessibility';
  values.set(key, '{"screenReader":true,"reduceMotion":"false"}');
  applyAccessibility();
  applyAccessibility();
  assert.equal(screenReaderEnabled(), true);
  assert.equal(scrollBehavior(), 'smooth');
  let changes = 0;
  const unsubscribe = subscribeAccessibility(() => {
    changes++;
  });

  motion.matches = true;
  motion.dispatchEvent(new Event('change'));
  assert.equal(changes, 1);
  assert.equal(attributes.get('data-reduced-motion'), true);
  assert.equal(scrollBehavior(), 'instant');
  const calls: string[] = [];
  flash({
    scrollIntoView: ({behavior}: ScrollIntoViewOptions) =>
      calls.push(String(behavior)),
    animate: () => calls.push('animate'),
  } as unknown as HTMLElement);

  assert.deepEqual(calls, ['instant']);
  contrast.matches = true;
  contrast.dispatchEvent(new Event('change'));
  assert.equal(attributes.get('data-increased-contrast'), true);
  setAccessibility({reduceMotion: true, increaseContrast: true});
  assert.deepEqual(JSON.parse(values.get(key) ?? '{}'), {
    reduceMotion: true,
    increaseContrast: true,
    screenReader: true,
    announceProgress: true,
  });

  motion.matches = false;
  contrast.matches = false;
  motion.dispatchEvent(new Event('change'));
  assert.equal(reducedMotion(), true);
  assert.equal(increasedContrast(), true);
  unsubscribe();
  values.set(key, 'invalid');
  view.dispatchEvent(Object.assign(new Event('storage'), {key}));
  assert.equal(screenReaderEnabled(), false);
  assert.equal(attributes.get('data-reduced-motion'), false);
  assert.equal(attributes.get('data-increased-contrast'), false);
  assert.equal(changes, 4);
});

test('Use the existing word preferences and save Off separately from motion', () => {
  const key = 'rokura:working-words';

  for (const value of ['plain', 'playful', 'off']) {
    values.set(key, value);
    assert.equal(getWords(), value);
  }

  values.set(key, 'unknown');
  assert.equal(getWords(), 'playful');
  setWorkingWords('off');
  assert.equal(values.get(key), 'off');
  assert.equal(reducedMotion(), false);
});

test('Preferences still work when the browser blocks storage', t => {
  const blocked = () => {
    throw new Error('Storage blocked');
  };

  t.mock.method(storage, 'getItem', blocked);
  t.mock.method(storage, 'setItem', blocked);
  setWorkingWords('plain');
  setAccessibility({reduceMotion: true});
  assert.equal(getWords(), 'plain');
  assert.equal(reducedMotion(), true);
});
