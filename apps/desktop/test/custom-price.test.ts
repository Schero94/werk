import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {parsePrice, priceText} from '../src/renderer/src/lib/custom-price.ts';

const boxes = (input = '', output = '', cacheRead = '', cacheWrite = '') => ({
  input,
  output,
  cacheRead,
  cacheWrite,
});

describe('custom model price form', () => {
  it('reads all-blank boxes as no price, so saving clears one', () => {
    assert.deepEqual(parsePrice(boxes()), {price: undefined});
    assert.deepEqual(parsePrice(boxes(' ', '  ')), {price: undefined});
  });

  it('needs both input and output', () => {
    assert.ok('invalid' in parsePrice(boxes('3')));
    assert.ok('invalid' in parsePrice(boxes('', '15')));
    assert.ok('invalid' in parsePrice(boxes('', '', '0.3')));
  });

  it('keeps cache rates only when given', () => {
    assert.deepEqual(parsePrice(boxes('3', '15')), {
      price: {input: 3, output: 15},
    });

    assert.deepEqual(parsePrice(boxes('3', '15', '0.3', '3.75')), {
      price: {input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75},
    });
  });

  it('accepts free models and refuses negative or absurd rates', () => {
    assert.deepEqual(parsePrice(boxes('0', '0')), {
      price: {input: 0, output: 0},
    });

    for (const bad of ['-1', 'abc', '10001', 'Infinity'])
      assert.ok('invalid' in parsePrice(boxes(bad, '1')), bad);
  });

  it('round-trips a saved price through the boxes', () => {
    const saved = {input: 0.45, output: 1.8, cacheRead: 0.05};
    assert.deepEqual(parsePrice(priceText(saved)), {price: saved});
    assert.deepEqual(priceText(null), boxes());
  });
});
