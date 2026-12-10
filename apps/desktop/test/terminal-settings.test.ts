import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  normalizeTerminalSettings,
  resolveTerminalFontFamily,
} from '../src/renderer/src/lib/terminal-settings.ts';

test('resolveTerminalFontFamily quotes single names and escapes special characters', () => {
  const fallback = 'ui-monospace, monospace';

  assert.equal(resolveTerminalFontFamily('', fallback), fallback);
  assert.equal(resolveTerminalFontFamily('   ', fallback), fallback);
  assert.equal(
    resolveTerminalFontFamily('Menlo', fallback),
    '"Menlo", ui-monospace, monospace',
  );

  assert.equal(
    resolveTerminalFontFamily("O'Reilly Mono", fallback),
    '"O\'Reilly Mono", ui-monospace, monospace',
  );

  assert.equal(
    resolveTerminalFontFamily('Back\\Slash "Pro"', fallback),
    '"Back\\\\Slash \\"Pro\\"", ui-monospace, monospace',
  );
});

test('resolveTerminalFontFamily passes through already-quoted values and font lists', () => {
  const fallback = 'ui-monospace, monospace';

  assert.equal(
    resolveTerminalFontFamily('"JetBrains Mono"', fallback),
    '"JetBrains Mono", ui-monospace, monospace',
  );

  assert.equal(
    resolveTerminalFontFamily("'Fira Code'", fallback),
    "'Fira Code', ui-monospace, monospace",
  );

  assert.equal(
    resolveTerminalFontFamily('MesloLGS NF, Menlo', fallback),
    'MesloLGS NF, Menlo, ui-monospace, monospace',
  );
});

test('normalizeTerminalSettings trims stored fontFamily whitespace', () => {
  assert.equal(
    normalizeTerminalSettings({fontFamily: '  Menlo  '}).fontFamily,
    'Menlo',
  );

  assert.equal(normalizeTerminalSettings({fontFamily: '   '}).fontFamily, '');
});
