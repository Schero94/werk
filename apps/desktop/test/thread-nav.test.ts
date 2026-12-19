import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {nextThreadIndex} from '../src/renderer/src/features/sidebar/thread-nav';

describe('nextThreadIndex', () => {
  it('returns -1 for an empty list', () => {
    assert.equal(nextThreadIndex(-1, 0, 1), -1);
    assert.equal(nextThreadIndex(0, 0, -1), -1);
  });

  it('picks first on ArrowDown and last on ArrowUp when nothing is selected', () => {
    assert.equal(nextThreadIndex(-1, 4, 1), 0);
    assert.equal(nextThreadIndex(-1, 4, -1), 3);
  });

  it('steps forward and backward and clamps at the ends', () => {
    assert.equal(nextThreadIndex(0, 3, -1), 0);
    assert.equal(nextThreadIndex(0, 3, 1), 1);
    assert.equal(nextThreadIndex(1, 3, 1), 2);
    assert.equal(nextThreadIndex(2, 3, 1), 2);
    assert.equal(nextThreadIndex(2, 3, -1), 1);
  });
});
