import {
  MAX_MEMORY_DETAILS,
  type MemoryDetail,
  type MemoryEntry,
  type MemoryProposalInput,
  type MemoryScope,
  type MemoryStore,
} from '@rokura/protocol';
import {generateText} from 'ai';

import {ROLE} from '../../shared/constants.ts';
import type {MemoryModel, MemoryUsage} from './types.ts';

/**
 * Dreaming: a pass over one scope's long-term memory that tidies it the way the Reflector tidies a thread's log.
 * It merges duplicates, flags contradictions and marks what looks out of date, but only as proposals: the user
 * approves each one in the Memory view. Plain function over a store, so a desktop timer or a server cron can run it.
 */

export const DREAM_SYSTEM = `You maintain an agent's long-term memory: short facts about a user and their codebases, kept between conversations.

You get the entries of one scope, one per line as "<id> | <topic> | <text>", where the text may end in {key: value; ...} with the entry's exact details. Details are kept for you (a merge combines them), so write only the summary text, never the {...} part. Propose the fewest changes that make it cleaner and more correct:
- MERGE entries that say the same thing, or that belong together, into one: "MERGE <id>, <id>, ... | <topic> | <merged text>". The first id is kept and rewritten; the others are removed.
- STALE an entry another one contradicts or supersedes, keeping the newer: "STALE <id> | <why>".
- REWRITE an entry that is unclear, too long or not self-contained: "REWRITE <id> | <topic> | <text>".
- RETOPIC an entry filed under the wrong topic: "RETOPIC <id> | <topic>".

Rules: one change per line, nothing else in the output. Never invent facts; merged and rewritten text may only use what the entries say. Topics are lowercase words joined by -. Keep each text a short plain-language summary, under 140 characters, and REWRITE texts crowded with ids, timestamps or numbers into one. Never include anything that looks like a secret. If nothing needs changing, output NONE.`;

export interface DreamInput {
  store: MemoryStore;
  scope: MemoryScope;
  model: MemoryModel;
  /** Names the run in each proposal's source, e.g. a date. */
  runId: string;
  /** At most this many entries are looked at, the most recent first. */
  maxEntries?: number;
  signal?: AbortSignal;
}

export interface DreamResult {
  proposed: number;
  usage: Pick<MemoryUsage, 'inputTokens' | 'outputTokens'>;
}

/** Proposes the tidy-ups; skips scopes with fewer than two entries, where there's nothing to merge. */
export async function dream(input: DreamInput): Promise<DreamResult> {
  const {store, scope} = input;
  const entries = await store.find({
    scopes: [scope],
    limit: input.maxEntries ?? 300,
  });

  if (entries.length < 2)
    return {proposed: 0, usage: {inputTokens: 0, outputTokens: 0}};

  const result = await generateText({
    model: input.model.model,
    providerOptions: input.model.providerOptions,
    system: DREAM_SYSTEM,
    messages: [
      {
        role: ROLE.user,
        content: entries
          .map(e => {
            const details = e.details?.length
              ? ` {${e.details.map(d => `${d.key}: ${d.value}`).join('; ')}}`
              : '';

            return `${e.id} | ${e.topic} | ${e.text.replace(/\s+/g, ' ')}${details}`;
          })
          .join('\n'),
      },
    ],
    temperature: 0.2,
    abortSignal: input.signal,
  });

  const pending = await store.proposals([scope]);
  const busy = new Set(
    pending.flatMap(p => ('entryId' in p.change ? [p.change.entryId] : [])),
  );

  const proposals = parseDream(
    result.text,
    entries,
    scope,
    `dream:${input.runId}`,
  )
    // One pending change per entry at a time, so approving one never makes another meaningless.
    .filter(p => !('entryId' in p.change) || !busy.has(p.change.entryId));

  let proposed = 0;

  for (const p of proposals) {
    try {
      await store.propose(p);
      proposed++;
    } catch {
      // e.g. text that looked like a secret: skip it.
    }
  }

  return {
    proposed,
    usage: {
      inputTokens: result.totalUsage.inputTokens ?? 0,
      outputTokens: result.totalUsage.outputTokens ?? 0,
    },
  };
}

const TOPIC = /^[a-z0-9][a-z0-9-]*$/;

/** The model's lines as proposals; anything malformed or naming unknown entries is dropped. */
export function parseDream(
  text: string,
  entries: readonly MemoryEntry[],
  scope: MemoryScope,
  source: string,
): MemoryProposalInput[] {
  const byId = new Map(entries.map(e => [e.id, e]));
  const used = new Set<string>();
  const out: MemoryProposalInput[] = [];
  const base = {scope, source, origin: 'agent' as const};

  const topicOf = (t: string | undefined) => {
    const v = t?.trim().toLowerCase();

    return v && TOPIC.test(v) && v.length <= 60 ? v : undefined;
  };

  const claim = (ids: string[]) => {
    if (!ids.length || ids.some(id => !byId.has(id) || used.has(id)))
      return false;
    for (const id of ids) used.add(id);

    return true;
  };

  for (const raw of text.split('\n')) {
    const line = raw.replace(/^\s*[-*]\s*/, '').trim();
    const m = /^(MERGE|STALE|REWRITE|RETOPIC)\s+(.+)$/.exec(line);
    if (!m) continue;
    const parts = m[2]!.split('|').map(s => s.trim());

    switch (m[1]) {
      case 'MERGE': {
        const ids = [
          ...new Set(
            parts[0]!
              .split(',')
              .map(s => s.trim())
              .filter(Boolean),
          ),
        ];

        const merged = parts[2]?.slice(0, 500);
        if (ids.length < 2 || !merged || !claim(ids)) break;
        const [keep, ...drop] = ids;
        const topic = topicOf(parts[1]);
        const reason = `Merges ${ids.length} entries that say the same thing.`;
        // The kept entry's details win on a shared key; the others' add to them.
        const byKey = new Map<string, MemoryDetail>();
        for (const id of ids)
          for (const d of byId.get(id)?.details ?? [])
            if (!byKey.has(d.key)) byKey.set(d.key, d);
        const details = [...byKey.values()].slice(0, MAX_MEMORY_DETAILS);
        out.push({
          ...base,
          change: {
            kind: 'update',
            entryId: keep!,
            fields: {
              text: merged,
              ...(details.length && {details}),
              ...(topic && {topic}),
            },
          },
          reason,
        });

        for (const id of drop)
          out.push({
            ...base,
            change: {kind: 'remove', entryId: id},
            reason: `Merged into: ${merged}`,
          });
        break;
      }

      case 'STALE': {
        const id = parts[0]!;
        if (!claim([id])) break;
        out.push({
          ...base,
          change: {kind: 'update', entryId: id, fields: {}, status: 'stale'},
          reason: parts[1] || 'Looks out of date.',
        });

        break;
      }

      case 'REWRITE': {
        const id = parts[0]!;
        const text = parts[2]?.slice(0, 500);
        if (!text || text === byId.get(id)?.text || !claim([id])) break;
        const topic = topicOf(parts[1]);
        out.push({
          ...base,
          change: {
            kind: 'update',
            entryId: id,
            fields: {text, ...(topic && {topic})},
          },
          reason: 'Clearer wording.',
        });

        break;
      }

      case 'RETOPIC': {
        const id = parts[0]!;
        const topic = topicOf(parts[1]);
        if (!topic || topic === byId.get(id)?.topic || !claim([id])) break;
        out.push({
          ...base,
          change: {kind: 'update', entryId: id, fields: {topic}},
          reason: `Files it under ${topic}.`,
        });

        break;
      }
    }
  }

  return out;
}
