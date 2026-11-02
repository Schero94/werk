import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {remarkFileLinks} from '../src/renderer/src/components/remark-file-links';

const para = (value: string) => ({
  type: 'root',
  children: [{type: 'paragraph', children: [{type: 'text', value}]}],
});

describe('remarkFileLinks', () => {
  it('links a bare file URL and leaves trailing punctuation out', () => {
    const tree = para('Open file:///Users/me/a/index.html. Done');
    remarkFileLinks()(tree);
    assert.deepEqual(tree.children[0]!.children, [
      {type: 'text', value: 'Open '},
      {
        type: 'link',
        url: 'file:///Users/me/a/index.html',
        children: [{type: 'text', value: 'file:///Users/me/a/index.html'}],
      },
      {type: 'text', value: '. Done'},
    ]);
  });

  it('leaves existing links and plain text alone', () => {
    const link = {
      type: 'link',
      url: 'file:///x',
      children: [{type: 'text', value: 'file:///x'}],
    };

    const tree = {
      type: 'root',
      children: [
        {type: 'paragraph', children: [link, {type: 'text', value: 'no url'}]},
      ],
    };

    remarkFileLinks()(tree);
    assert.deepEqual(tree.children[0]!.children, [
      link,
      {type: 'text', value: 'no url'},
    ]);
  });
});
