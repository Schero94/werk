import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import type {ThreadSummary} from '@n8n-werk/protocol/host-api/types';

import {
  folderMoved,
  NO_FOLDERS,
  threadFiled,
  threadsIn,
  threadTree,
  withFolder,
  withoutFolder,
} from '../src/renderer/src/features/sidebar/folder-model';

const thread = (id: string, startedBy?: string) =>
  ({id, startedBy}) as ThreadSummary;

const folders = withFolder(
  withFolder(NO_FOLDERS, {id: 'a', name: 'A', parentId: null}),
  {id: 'b', name: 'B', parentId: 'a'},
);

describe('folder model', () => {
  it('nests sub-threads under their parent, whatever folder they were filed in', () => {
    const s = threadFiled(threadFiled(folders, 'lead', 'b'), 'kid', 'a');
    const tree = threadTree(
      [thread('lead'), thread('kid', 'lead'), thread('loose')],
      s,
    );

    assert.deepEqual(
      tree.roots.get('b')?.map(t => t.id),
      ['lead'],
    );

    assert.deepEqual(
      tree.roots.get(null)?.map(t => t.id),
      ['loose'],
    );

    assert.deepEqual(
      tree.kids.get('lead')?.map(t => t.id),
      ['kid'],
    );

    assert.deepEqual(
      threadsIn(tree, s.folders, 'a').map(t => t.id),
      ['lead', 'kid'],
    );
  });

  it('puts a sub-thread whose parent is gone, and a thread in a deleted folder, at the top level', () => {
    const s = threadFiled(folders, 'x', 'gone');
    const tree = threadTree([thread('orphan', 'archived'), thread('x')], s);

    assert.deepEqual(
      tree.roots.get(null)?.map(t => t.id),
      ['orphan', 'x'],
    );
  });

  it('moves what a deleted folder held up one level', () => {
    const s = withoutFolder(threadFiled(folders, 't', 'b'), 'a');

    assert.deepEqual(s.folders, [{id: 'b', name: 'B', parentId: null}]);
    assert.deepEqual(s.placed, {t: 'b'});
    assert.deepEqual(withoutFolder(s, 'b').placed, {});
  });

  it('never moves a folder into itself or one inside it', () => {
    assert.equal(folderMoved(folders, 'a', 'b'), folders);
    assert.equal(folderMoved(folders, 'a', 'a'), folders);
    assert.equal(
      folderMoved(folders, 'b', null).folders.find(f => f.id === 'b')?.parentId,
      null,
    );
  });
});
