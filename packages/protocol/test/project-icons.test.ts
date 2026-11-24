import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  PROJECT_GLYPHS,
  randomProjectIcon,
} from '../src/host-api/project-icons.ts';
import {PROJECT_COLORS, type ProjectIcon} from '../src/host-api/types.ts';

test('random project icons spread over the colors and glyphs before repeating', () => {
  const icons: ProjectIcon[] = [];
  for (let i = 0; i < 14; i++) icons.push(randomProjectIcon(icons));

  // Fourteen colors are in the draw: not gray (the default's look) or white.
  assert.equal(new Set(icons.map(i => i.color)).size, 14);
  assert.equal(new Set(icons.map(i => i.glyph)).size, 14);

  for (const icon of icons) {
    assert.ok(PROJECT_COLORS.includes(icon.color));
    assert.ok((PROJECT_GLYPHS as readonly string[]).includes(icon.glyph));
    assert.ok(!['gray', 'white'].includes(icon.color));
    assert.notEqual(icon.glyph, 'stack');
  }
});

test('projects without an icon, or with an emoji, do not upset the pick', () => {
  const icon = randomProjectIcon(
    [undefined, {glyph: '🐇', color: 'blush'}],
    () => 0,
  );

  assert.deepEqual(icon, {glyph: 'box', color: 'red'});
});
