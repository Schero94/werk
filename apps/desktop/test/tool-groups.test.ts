import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  filterTools,
  groupTools,
  toolKind,
  toolSubject,
} from '../src/renderer/src/features/mcp/tool-groups.ts';

test('tool kinds come from the leading verb', () => {
  assert.equal(toolKind('list_comments'), 'read');
  assert.equal(toolKind('getIssue'), 'read');
  assert.equal(toolKind('save_document'), 'write');
  assert.equal(toolKind('prepare_attachment_upload'), 'write');
  assert.equal(toolKind('delete_attachment'), 'remove');
  assert.equal(toolKind('browser_navigate'), null);
});

test('subjects collapse verb, plural, and operation suffixes', () => {
  assert.equal(toolSubject('get_attachment'), 'attachment');
  assert.equal(toolSubject('prepare_attachment_upload'), 'attachment');
  assert.equal(toolSubject('create_attachment_from_upload'), 'attachment');
  assert.equal(toolSubject('list_agent_skills'), 'agent_skill');
  assert.equal(toolSubject('get_agent_skill'), 'agent_skill');
  assert.equal(toolSubject('list_issue_statuses'), 'issue_status');
  assert.equal(toolSubject('get_issue_status'), 'issue_status');
  assert.equal(toolSubject('listIssues'), 'issue');
  assert.equal(toolSubject('list_comments'), 'comment');
});

test('a large catalog splits into subject sections, with singletons in Other', () => {
  const groups = groupTools([
    {name: 'get_attachment'},
    {name: 'prepare_attachment_upload'},
    {name: 'create_attachment_from_upload'},
    {name: 'create_attachment'},
    {name: 'delete_attachment'},
    {name: 'list_agent_skills'},
    {name: 'get_agent_skill'},
    {name: 'list_comments'},
    {name: 'save_comment'},
    {name: 'delete_comment'},
    {name: 'list_cycles'},
    {name: 'list_custom_views'},
    {name: 'get_document'},
    {name: 'list_documents'},
    {name: 'save_document'},
  ]);

  assert.deepEqual(
    groups.map(group => [group.label, group.tools.map(tool => tool.name)]),
    [
      [
        'Attachment',
        [
          'get_attachment',
          'create_attachment',
          'create_attachment_from_upload',
          'prepare_attachment_upload',
          'delete_attachment',
        ],
      ],
      ['Comment', ['list_comments', 'save_comment', 'delete_comment']],
      ['Document', ['list_documents', 'get_document', 'save_document']],
      ['Agent skill', ['list_agent_skills', 'get_agent_skill']],
      ['Other', ['list_custom_views', 'list_cycles']],
    ],
  );
});

test('issues stay separate from issue statuses', () => {
  const groups = groupTools([
    {name: 'save_issue'},
    {name: 'list_issues'},
    {name: 'get_issue'},
    {name: 'list_issue_statuses'},
    {name: 'get_issue_status'},
  ]);

  assert.deepEqual(
    groups.map(group => [group.id, group.tools.map(tool => tool.name)]),
    [
      ['issue', ['list_issues', 'get_issue', 'save_issue']],
      ['issue_status', ['list_issue_statuses', 'get_issue_status']],
    ],
  );
});

test("a catalog that doesn't split stays one alphabetical list", () => {
  const groups = groupTools([{name: 'gamma'}, {name: 'alpha'}, {name: 'beta'}]);
  assert.deepEqual(groups, [
    {
      id: 'all',
      label: 'All',
      tools: [{name: 'alpha'}, {name: 'beta'}, {name: 'gamma'}],
    },
  ]);
});

test('search matches names and descriptions, with the name first', () => {
  const tools = [
    {name: 'save_issue', description: 'Create or update an issue'},
    {name: 'list_comments', description: 'List issue comments'},
    {name: 'get_issue', description: 'Retrieve an issue by id'},
  ];

  assert.deepEqual(
    filterTools(tools, 'issue').map(tool => tool.name),
    ['get_issue', 'save_issue', 'list_comments'],
  );

  assert.deepEqual(
    filterTools(tools, 'issue status').map(tool => tool.name),
    [],
  );

  assert.deepEqual(
    filterTools(
      [
        {name: 'prepare_attachment_upload'},
        {name: 'get_attachment'},
        {name: 'create_attachment_from_upload'},
      ],
      'attachment upload',
    ).map(tool => tool.name),
    ['create_attachment_from_upload', 'prepare_attachment_upload'],
  );

  assert.deepEqual(
    filterTools(tools, '  ').map(tool => tool.name),
    ['save_issue', 'list_comments', 'get_issue'],
  );
});
