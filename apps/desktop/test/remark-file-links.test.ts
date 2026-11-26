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

  it('links inline code that is a whole URL, keeping it code', () => {
    const url = 'http://localhost:4310/#access=33xx2wFWTX9H';
    const code = {type: 'inlineCode', value: url};
    const other = {type: 'inlineCode', value: 'run http://x now'};
    const tree = {
      type: 'root',
      children: [{type: 'paragraph', children: [code, other]}],
    };

    remarkFileLinks()(tree);
    assert.deepEqual(tree.children[0]!.children, [
      {type: 'link', url, children: [code]},
      other,
    ]);
  });

  it('leaves code already inside a link alone', () => {
    const link = {
      type: 'link',
      url: 'https://a.dev',
      children: [{type: 'inlineCode', value: 'https://a.dev'}],
    };

    const tree = {
      type: 'root',
      children: [{type: 'paragraph', children: [link]}],
    };

    remarkFileLinks()(tree);
    assert.deepEqual(tree.children[0]!.children, [link]);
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
