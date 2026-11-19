import assert from 'node:assert/strict';
import {test} from 'node:test';

import {themeCss} from '../src/canvas/canvas-theme';

const modes = (css: string) => css.split(':root[data-mode="dark"]');

test('a light design sets its surfaces in light mode and only its accent in dark', () => {
  const [day, night] = modes(
    themeCss({
      primary: '#5e6ad2',
      surface: '#ffffff',
      ink: '#0f1011',
      font: 'Geist',
      radius: '6px',
    }),
  );

  assert.match(day!, /--color-surface: #ffffff;/);
  assert.match(day!, /--font-sans: Geist,/);
  assert.match(day!, /--radius-control: 6px;/);
  assert.match(night!, /--color-primary: #5e6ad2;/);
  assert.doesNotMatch(night!, /--color-surface:/);
});

test('a design given dark is the dark look, and light mode keeps the kit surfaces', () => {
  const [day, night] = modes(
    themeCss({primary: '#5e6ad2', surface: '#101114', ink: '#f7f8f8'}),
  );

  assert.doesNotMatch(day!, /--color-surface:/);
  assert.match(day!, /--color-primary: #5e6ad2;/);
  assert.match(night!, /--color-surface: #101114;/);
});

test("a design's own dark colours are used in dark mode, with its accent", () => {
  const night = modes(
    themeCss({
      primary: '#5e6ad2',
      surface: '#ffffff',
      dark: {surface: '#101114'},
    }),
  )[1]!;

  assert.match(night, /--color-surface: #101114;/);
  assert.match(night, /--color-primary: #5e6ad2;/);
});

test('no theme adds nothing to the kit', () => {
  assert.equal(themeCss(null), '');
});
