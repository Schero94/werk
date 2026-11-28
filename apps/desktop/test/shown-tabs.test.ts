import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  shownTabs,
  tabToOpen,
} from '../src/renderer/src/features/settings/shown-tabs.ts';

const TABS = [
  {id: 'models'},
  {id: 'cloud', flag: 'cloud'},
  {id: 'account-cloud', flags: ['cloud', 'account']},
  {id: 'flags'},
] as const;

test('a tab behind a feature flag shows only while the flag is on', () => {
  assert.deepEqual(
    shownTabs(TABS, () => false).map(t => t.id),
    ['models', 'flags'],
  );

  assert.deepEqual(
    shownTabs(TABS, id => id === 'cloud').map(t => t.id),
    ['models', 'cloud', 'account-cloud', 'flags'],
  );

  assert.deepEqual(
    shownTabs(TABS, id => id === 'account').map(t => t.id),
    ['models', 'account-cloud', 'flags'],
  );
});

test('a saved tab that is hidden opens Feature flags instead', () => {
  const off = shownTabs(TABS, () => false);
  assert.equal(tabToOpen('cloud', off, 'flags'), 'flags');
  assert.equal(tabToOpen('models', off, 'flags'), 'models');
  assert.equal(
    tabToOpen(
      'cloud',
      shownTabs(TABS, () => true),
      'flags',
    ),
    'cloud',
  );
});
