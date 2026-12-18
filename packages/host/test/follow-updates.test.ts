import assert from 'node:assert/strict';
import {test} from 'node:test';

import {McpFollow} from '@n8n-loop/protocol';

import {
  currentNotices,
  fillDetail,
  notice,
} from '../src/threads/follow-updates.ts';

const pagedFollow: McpFollow = {
  name: 'example',
  event: 'conveyor.run',
  arguments: {runId: 1},
  notices: [
    {
      label: 'Item',
      key: 'id',
      detail: 'text',
      snapshot: {
        tool: 'list_items',
        rows: 'items',
        page: {next: 'nextBefore', before: 'before'},
      },
    },
  ],
};

test('unavailable optional detail preserves the alert, and unsafe URLs never become actions', async () => {
  const rule = {
    label: 'Blocked',
    detail: 'reason',
    link: {field: 'url', label: 'View'},
    snapshot: {
      tool: 'inbox',
      rows: 'items',
      where: {runId: 1},
      onMissingDetail: true,
    },
  };

  const f = {...pagedFollow, notices: [rule]};

  for (const url of [
    'file:///tmp/test',
    'javascript:alert(1)',
    'https://user:secret@example.com',
    'not a URL',
  ]) {
    assert.equal(McpFollow.safeParse({...f, subjectUrl: url}).success, false);
    const item = notice(f, {url}, 'push');
    assert.ok(item);
    await fillDetail(rule, item, async () => {
      throw new Error('unavailable');
    });

    assert.equal(item.message, 'Blocked');
    assert.equal(item.display?.link, undefined);
    assert.ok(!JSON.stringify(item).includes(url));
  }
});

test('currentNotices rejects repeated page cursors', async () => {
  await assert.rejects(
    currentNotices(pagedFollow, async () => ({
      items: [{id: 'a', text: 'hello'}],
      nextBefore: 'same-cursor',
    })),
    /Repeated page cursor/,
  );
});

test('currentNotices enforces MAX_PAGES pagination limit', async () => {
  let page = 0;
  await assert.rejects(
    currentNotices(pagedFollow, async () => {
      page += 1;

      return {
        items: [{id: `item-${page}`, text: `row ${page}`}],
        nextBefore: `cursor-${page}`,
      };
    }),
    /Too many snapshot pages/,
  );

  assert.equal(page, 50);
});
