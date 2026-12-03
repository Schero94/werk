import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, it} from 'node:test';

import {historyTool} from '../../../core/src/control/capabilities/history-tool.ts';
import {openStorage} from '../../src/data/pg/open-storage';
import type {PgMemoryStore} from '../../src/data/pg/pg-memory-store';
import {PgOrgEventStore} from '../../src/data/pg/pg-org-events';
import {
  memorySqlTool,
  rewriteRelationNames,
  runMemorySql,
  validateMemorySql,
} from '../../src/memory/memory-sql-tool';
import {searchThreads} from '../../src/memory/thread-search';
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

      // 3. Title search + recency boost in searchThreads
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

      const ranked = await searchThreads(storage, fakeStore, 't-cur', {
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

      // 5. Migration 7 permanent views (`memory_entries_view` / `memory_events_view`) + `app.visibilities` RLS via `query_memory`
      // Seed thread records so `memory_events_view` joins `records` natively.
      await pgStorage.sql.query(
        `insert into records (account_id, kind, id, rev, pos, data)
         values ($1, 'threads', 't-new', 1, 1, $2::json),
                ($1, 'threads', 't-secret', 1, 2, $3::json)`,
        [
          pgStorage.accountId,
          JSON.stringify({
            id: 't-new',
            title: 'P-RLY-1556 canceled',
            projectId: 'p1',
            updatedAt: Date.now() - 2 * 86_400_000,
            visibility: 'org',
          }),
          JSON.stringify({
            id: 't-secret',
            title: 'Staff-only Meridian thread',
            projectId: 'p1',
            updatedAt: Date.now() - 1 * 86_400_000,
            visibility: 'team:coreex-staff',
          }),
        ],
      );

      await storage.threadLog.write('t-secret', {
        events: [],
        history: [
          {role: 'user', content: 'Meridian headcount breakdown'},
          {role: 'assistant', content: 'Confidential staff headcount.'},
        ],
      });

      // Validation & relation rewriting checks
      assert.ok(validateMemorySql('SELECT * FROM records'));
      assert.ok(validateMemorySql('SELECT * FROM documents'));
      assert.ok(validateMemorySql('DELETE FROM memories'));
      assert.ok(validateMemorySql("SELECT current_setting('app.account_id')"));
      assert.equal(validateMemorySql('SELECT id FROM memories LIMIT 5'), null);
      assert.match(
        rewriteRelationNames('SELECT id FROM memories JOIN events ON true'),
        /FROM memory_entries_view JOIN memory_events_view/,
      );

      // Org-only caller: sees `t-new` and `P-RLY-1556` linear event, but NOT `team:coreex-staff` rows across memories/threads/org_events.
      const orgSql = await runMemorySql(
        {
          sql: pgStorage.sql,
          accountId: pgStorage.accountId,
          visibilities: ['org'],
        },
        `SELECT 'memory' AS kind, id, visibility FROM memories
         UNION ALL
         SELECT source_type AS kind, container_id AS id, visibility FROM events
         ORDER BY kind, id`,
      );

      assert.ok(
        orgSql.rows.every(r => r.visibility === 'org'),
        `expected only org rows, got ${JSON.stringify(orgSql.rows)}`,
      );

      assert.ok(
        orgSql.rows.some(r => r.kind === 'linear' && r.id === 'P-RLY-1556'),
      );

      assert.ok(orgSql.rows.some(r => r.kind === 'thread' && r.id === 't-new'));

      // Staff caller: sees both org and team:coreex-staff rows across memories, threads, and org_events.
      const staffSql = await runMemorySql(
        {
          sql: pgStorage.sql,
          accountId: pgStorage.accountId,
          visibilities: ['org', 'team:coreex-staff'],
        },
        `SELECT 'memory' AS kind, id, visibility FROM memories
         UNION ALL
         SELECT source_type AS kind, container_id AS id, visibility FROM events`,
      );

      assert.ok(
        staffSql.rows.some(
          r => r.kind === 'memory' && r.visibility === 'team:coreex-staff',
        ),
      );

      assert.ok(
        staffSql.rows.some(
          r => r.kind === 'notion' && r.id === 'page-meridian',
        ),
      );

      assert.ok(
        staffSql.rows.some(r => r.kind === 'thread' && r.id === 't-secret'),
      );

      // Session summaries stored in org_events appear in `events` with source_type = 'session_summary'
      // and respect visibility ACLs + chronological ordering.
      await orgEvents.upsert({
        id: 'session_summary:t-new',
        sourceType: 'session_summary',
        externalId: 't-new',
        title: 'P-RLY-1556 canceled',
        body: 'Session 1 summary: Decided to cancel P-RLY-1556 and move approvals to shared harness.',
        visibility: 'org',
        occurredAt: Date.now() - 2 * 86_400_000,
        metadata: {projectId: 'p1'},
      });

      await orgEvents.upsert({
        id: 'session_summary:t-secret',
        sourceType: 'session_summary',
        externalId: 't-secret',
        title: 'Staff-only Meridian thread',
        body: 'Session 2 summary: Confidential Meridian headcount plan.',
        visibility: 'team:coreex-staff',
        occurredAt: Date.now() - 1 * 86_400_000,
        metadata: {projectId: 'p1'},
      });

      const summaryOrgSql = await runMemorySql(
        {
          sql: pgStorage.sql,
          accountId: pgStorage.accountId,
          visibilities: ['org'],
        },
        `SELECT container_id, title, body FROM events
         WHERE source_type = 'session_summary'
         ORDER BY occurred_at ASC`,
      );

      assert.equal(summaryOrgSql.rows.length, 1);
      assert.equal(summaryOrgSql.rows[0]?.container_id, 't-new');
      assert.match(String(summaryOrgSql.rows[0]?.body), /P-RLY-1556/);

      // Telemetry hook fires on both success and SQL errors.
      const telemetryEvents: Array<{ok: boolean; rows: number}> = [];
      const qTool = memorySqlTool({
        sql: pgStorage.sql,
        accountId: pgStorage.accountId,
        visibilities: ['org'],
        onQuery: s => telemetryEvents.push({ok: s.ok, rows: s.rows}),
      });

      const okRes = await qTool.run(
        {sql: 'SELECT count(*)::int AS n FROM events'},
        {} as never,
      );

      assert.equal(okRes.ok, true);
      const errRes = await qTool.run(
        {sql: 'SELECT * FROM pg_tables'},
        {} as never,
      );

      assert.equal(errRes.ok, false);
      assert.equal(telemetryEvents.length, 2);
      assert.equal(telemetryEvents[0]?.ok, true);
      assert.equal(telemetryEvents[1]?.ok, false);
    } finally {
      await storage.close?.();
      rmSync(dir, {recursive: true, force: true});
    }
  });
});
