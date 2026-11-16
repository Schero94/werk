/// <reference lib="dom" />
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

import {
  applyTheme,
  getColorMode,
  getThemePreference,
  isThemePreference,
  setThemePreference,
  subscribeTheme,
} from '../src/renderer/src/lib/theme.ts';

test('theme defaults to dark and preserves explicit choices', async t => {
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
    removeItem: (key: string) => {
      if (blocked) throw new Error('blocked');
      saved.delete(key);
    },
  };

  const media = Object.assign(new EventTarget(), {matches: true});
  let mediaCalls = 0;
  const win = Object.assign(new EventTarget(), {
    matchMedia: () => {
      mediaCalls++;

      return media;
    },
  });

  const dataset: Record<string, string> = {};
  let darkClass = false;
  const doc = {
    documentElement: {
      dataset,
      classList: {
        toggle: (_name: string, enabled: boolean) => {
          darkClass = enabled;
        },
      },
    },
  };

  const globals = {window: win, document: doc, localStorage: storage};
  const originals = new Map(
    Object.keys(globals).map(key => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );

  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, {value, configurable: true});
  t.after(() => {
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });

  const system = (dark: boolean) => {
    media.matches = dark;
    media.dispatchEvent(new Event('change'));
  };

  await t.test(
    'missing preference uses dark mode and initialization is idempotent',
    () => {
      applyTheme();
      applyTheme();
      assert.equal(mediaCalls, 1);
      assert.equal(getThemePreference(), 'dark');
      assert.equal(getColorMode(), 'dark');
      assert.equal(dataset.theme, 'n8n');
      assert.equal(dataset.colorMode, 'dark');
      assert.equal(darkClass, true);
      system(false);
      assert.equal(dataset.colorMode, 'dark');
      assert.equal(darkClass, true);
    },
  );

  await t.test(
    'explicit choices persist, ignore OS changes and notify after CSS updates',
    () => {
      const seen: string[] = [];
      const off = subscribeTheme(() => seen.push(dataset.colorMode!));
      setThemePreference('dark');
      assert.equal(saved.get('rokura:theme'), 'dark');
      system(true);
      system(false);
      assert.equal(dataset.colorMode, 'dark');
      setThemePreference('light');
      system(true);
      assert.equal(dataset.colorMode, 'light');
      assert.equal(saved.get('rokura:theme'), 'light');
      assert.deepEqual(seen, ['dark', 'light']);
      off();
      setThemePreference('system');
      assert.deepEqual(seen, ['dark', 'light']);
      assert.equal(saved.get('rokura:theme'), 'system');
      assert.equal(dataset.colorMode, 'dark');
      system(false);
      assert.equal(dataset.colorMode, 'light');
      assert.equal(darkClass, false);
      system(true);
      assert.equal(dataset.colorMode, 'dark');
    },
  );

  await t.test(
    'storage changes restore saved choices and reject invalid values',
    () => {
      const sync = () =>
        win.dispatchEvent(
          Object.assign(new Event('storage'), {key: 'rokura:theme'}),
        );

      saved.set('rokura:theme', 'light');
      sync();
      assert.equal(getThemePreference(), 'light');
      saved.set('rokura:theme', 'invalid');
      sync();
      assert.equal(getThemePreference(), 'dark');
      assert.equal(dataset.colorMode, 'dark');
      saved.set('rokura:theme', 'system');
      sync();
      assert.equal(getThemePreference(), 'system');
      system(false);
      assert.equal(dataset.colorMode, 'light');
      assert.equal(isThemePreference('invalid'), false);
      assert.equal(isThemePreference(null), false);
    },
  );

  await t.test('unavailable storage does not prevent a session choice', () => {
    blocked = true;
    assert.doesNotThrow(() => setThemePreference('light'));
    assert.equal(dataset.colorMode, 'light');
    assert.doesNotThrow(() =>
      win.dispatchEvent(Object.assign(new Event('storage'), {key: null})),
    );

    assert.equal(getThemePreference(), 'dark');
    assert.equal(getColorMode(), 'dark');
  });
});

test('light and dark provide the same semantic colour roles', () => {
  const tokens = (mode: string) => {
    const css = readFileSync(
      new URL(
        `../src/renderer/src/styles/themes/n8n-${mode}.css`,
        import.meta.url,
      ),
      'utf8',
    );

    return [...css.matchAll(/(--[\w-]+):/g)].map(match => match[1]).sort();
  };

  assert.deepEqual(tokens('light'), tokens('dark'));
  assert.ok(tokens('dark').length > 85);
});
