import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, it} from 'node:test';

import {historyTool} from '../../../core/src/control/capabilities/history-tool.ts';
import {openStorage} from '../../src/data/pg/open-storage';
import type {PgMemoryStore} from '../../src/data/pg/pg-memory-store';
import {PgOrgEventStore} from '../../src/data/pg/pg-org-events';
import {searchThreadArchive} from '../../src/memory/thread-search';
import type {WorkspaceStore} from '../../src/stores/workspace-store';

describe('org memory v2: giant threads, ACL visibility, recency, and org_events', () => {
  it('supports windowed giant-thread reads, turn pointers, ACL isolation, and org_events FTS', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'loop-org-mem-v2-'));
    const {storage} = await openStorage(dir, true);

    try {
      // 1. Giant-thread turn pointers + windowed readTurnWindow / listTurnSummaries + compact tool results
      const bigDump = 'x'.repeat(12_000);
      const history = [
        {role: 'user' as const, content: 'Turn 1: start soak test'},
        {role: 'assistant' as const, content: 'Starting soak test.'},
        {role: 'user' as const, content: 'Turn 2: inspect KNO-914 rollback'},
        {
          role: 'assistant' as const,
          content: [
            {
              type: 'tool-call' as const,
              toolCallId: 'tc-huge',
              toolName: 'run_command',
              input: {command: 'kubectl logs'},
            },
            {
              type: 'tool-result' as const,
              toolCallId: 'tc-huge',
              toolName: 'run_command',
              output: {type: 'text' as const, value: bigDump},
            },
            {
              type: 'text' as const,
              text: 'Rolled back CHUNKER_MODE=fixed_v2 on KNO-914.',
            },
          ],
        },
        {role: 'user' as const, content: 'Turn 3: wrap up'},
        {role: 'assistant' as const, content: 'All green.'},
      ];

      await storage.threadLog.write('t-giant', {events: [], history});

      const hits = await storage.threadLog.search!({
        query: 'CHUNKER_MODE fixed_v2 KNO-914',
      });

      assert.equal(hits.length, 1);
      assert.equal(hits[0]!.threadId, 't-giant');
      assert.equal(hits[0]!.turn, 2);

      // Windowed read without calling loadFull
      let fullLoaded = false;
      const hTool = historyTool(() => [], {
        readTurn: (id, turn) => storage.threadLog.readTurnWindow!(id, turn),
        listTurns: (id, offset, limit) =>
          storage.threadLog.listTurnSummaries!(id, offset, limit),
        loadFull: async () => {
          fullLoaded = true;

          return null;
        },
      });

      const listRes = await hTool.run(
        {thread_id: 't-giant', offset: 0, limit: 2},
        {} as never,
      );

      assert.equal(listRes.ok, true);
      assert.equal(fullLoaded, false);
      assert.match(listRes.output, /showing turns 1–2 of 3/);

      const compactTurn = await hTool.run(
        {thread_id: 't-giant', turn: 2},
        {} as never,
      );

      assert.equal(compactTurn.ok, true);
      assert.equal(fullLoaded, false);
      assert.ok(
        compactTurn.output.length < 1500,
        `expected compact turn output, got ${compactTurn.output.length} chars`,
      );

      assert.match(compactTurn.output, /chars omitted/);

      const expandedTurn = await hTool.run(
        {thread_id: 't-giant', turn: 2, include_tool_results: true},
        {} as never,
      );

      assert.equal(expandedTurn.ok, true);
      assert.ok(expandedTurn.output.length > 10_000);

      // 2. ACL visibility filtering on memories + thread search
      const pgMem = storage.memories!(() => []) as PgMemoryStore;
      await pgMem.apply(
        {kind: 'team', teamId: 'coreex-staff'},
        {
          kind: 'add',
          fields: {
            topic: 'reorg',
            text: 'Project Meridian moves KNO headcount under CONTEXT.',
            confidence: 'observed',
            visibility: 'team:coreex-staff',
            authorId: 'staff-lead',
          },
        },
        'user',
      );

      const orgVisible = await pgMem.find({
        scopes: [{kind: 'team', teamId: 'coreex-staff'}],
        text: 'Project Meridian',
        visibilities: ['org'],
      });

      assert.equal(orgVisible.length, 0);

      const staffVisible = await pgMem.find({
        scopes: [{kind: 'team', teamId: 'coreex-staff'}],
        text: 'Project Meridian',
        visibilities: ['org', 'team:coreex-staff'],
      });

      assert.equal(staffVisible.length, 1);
      assert.equal(staffVisible[0]!.visibility, 'team:coreex-staff');

      // 3. Title search + recency boost in searchThreadArchive
      await storage.threadLog.write('t-old', {
        events: [],
        history: [
          {role: 'user', content: 'P-RLY-1556 Relay OAuth proxy kickoff'},
          {role: 'assistant', content: 'Planning P-RLY-1556.'},
        ],
      });

      await storage.threadLog.write('t-new', {
        events: [],
        history: [
          {role: 'user', content: 'P-RLY-1556 Relay OAuth proxy status'},
          {role: 'assistant', content: 'P-RLY-1556 is canceled.'},
        ],
      });

      const fakeStore = {
        projects: [{id: 'p1', name: 'n8n'}],
        threads: [
          {
            id: 't-old',
            projectId: 'p1',
            title: 'P-RLY-1556 kickoff',
            updatedAt: Date.now() - 60 * 86_400_000,
          },
          {
            id: 't-new',
            projectId: 'p1',
            title: 'P-RLY-1556 canceled',
            updatedAt: Date.now() - 2 * 86_400_000,
          },
        ],
      } as unknown as WorkspaceStore;

      const ranked = await searchThreadArchive(storage, fakeStore, 't-cur', {
        query: 'P-RLY-1556 Relay OAuth proxy',
      });

      assert.equal(ranked[0]?.threadId, 't-new');

      // 4. Append-only org_events table (Linear/Notion/Slack) with ACL + structured filters
      const pgStorage = storage as unknown as {
        sql: import('../../src/data/pg/sql').Sql;
        accountId: string;
      };

      const orgEvents = new PgOrgEventStore(pgStorage.sql, pgStorage.accountId);
      await orgEvents.upsertBatch([
        {
          sourceType: 'linear',
          externalId: 'P-RLY-1556',
          team: 'RLY',
          visibility: 'org',
          authorId: 'alice',
          title: 'P-RLY-1556 Relay OAuth credential proxy — Canceled',
          body: 'Canceled in favor of direct MCP OAuth refresh.',
          sourceUrl: 'https://linear.app/n8n/project/p-rly-1556',
          occurredAt: Date.now() - 5 * 86_400_000,
        },
        {
          sourceType: 'notion',
          externalId: 'page-meridian',
          team: 'COREEX',
          visibility: 'team:coreex-staff',
          authorId: 'staff-lead',
          title: 'Project Meridian Q3 headcount plan',
          body: 'Confidential staff-only reorg notes.',
          occurredAt: Date.now() - 3 * 86_400_000,
        },
      ]);

      const linearHits = await orgEvents.search({
        query: 'P-RLY-1556 MCP OAuth',
        sourceTypes: ['linear'],
        visibilities: ['org'],
      });

      assert.equal(linearHits.length, 1);
      assert.equal(linearHits[0]!.externalId, 'P-RLY-1556');

      const blockedMeridian = await orgEvents.search({
        query: 'Project Meridian headcount',
        visibilities: ['org'],
      });

      assert.equal(blockedMeridian.length, 0);

      const allowedMeridian = await orgEvents.search({
        query: 'Project Meridian headcount',
        visibilities: ['org', 'team:coreex-staff'],
      });

      assert.equal(allowedMeridian.length, 1);
    } finally {
      await storage.close?.();
      rmSync(dir, {recursive: true, force: true});
    }
  });
});
