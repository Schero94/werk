import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {SessionInfo, Workspace} from '@n8n-werk/protocol/host-api/types';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

import {usePlace} from '../src/renderer/src/app/use-place.ts';

function localOnCloud(
  placement: 'cloud' | 'local',
  orchestratorGroupId?: string,
) {
  const thread = {id: 't', projectId: 'p', placement, orchestratorGroupId};
  const workspace = {
    local: false,
    projects: [],
    threads: [thread],
  } as Workspace;

  const session = {
    threadId: thread.id,
    projectId: thread.projectId,
  } as SessionInfo;

  function Probe() {
    return String(usePlace(workspace, session, false).localOnCloud);
  }

  return renderToStaticMarkup(createElement(Probe)) === 'true';
}

test('only desktop checkouts are read-only on a cloud-only host', () => {
  assert.equal(localOnCloud('local', 'group'), false);
  assert.equal(localOnCloud('local'), true);
  assert.equal(localOnCloud('cloud'), false);
});
