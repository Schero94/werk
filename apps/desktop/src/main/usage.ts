import type { CoreEvent, StepUsage } from "@rokura/protocol";
import type { UsageEntry } from "../shared/types";
import type { ThreadMeta } from "./stores/workspace-store";

/** A local calendar day as YYYY-MM-DD. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * A thread's model calls summed per day, each dated by the turn it belongs to.
 * Turns from before start times were recorded take the last known time, starting from the thread's creation;
 * the thread's last turn is the one its `updatedAt` marks.
 * A fork's copied turns are left out, as the thread they came from already counts them.
 */
export function threadUsage(
  meta: Pick<ThreadMeta, "id" | "projectId" | "createdAt" | "updatedAt" | "inheritedTurns">,
  events: readonly CoreEvent[],
): UsageEntry[] {
  const lastStart = events.findLastIndex((e) => e.type === "turn.started");
  const byDay = new Map<string, UsageEntry>();
  let when = meta.createdAt;
  let approximate = false;
  let turn = -1;
  events.forEach((e, i) => {
    if (e.type === "turn.started") {
      turn++;
      approximate = e.at === undefined;
      when = e.at ?? (i === lastStart ? meta.updatedAt : when);
      return;
    }
    // Subagents' model calls are the thread's too, and so are observational memory's.
    const memory = e.type === "memory.updated";
    if ((e.type !== "context.updated" && e.type !== "agent.step" && !memory) || !e.step) return;
    if (turn < (meta.inheritedTurns ?? 0)) return;
    const day = dayKey(when);
    const model = memory ? e.model : undefined;
    const key = memory ? `${day} memory ${model ?? ""}` : day;
    let entry = byDay.get(key);
    if (!entry) {
      entry = {
        day,
        threadId: meta.id,
        projectId: meta.projectId,
        usage: emptyUsage(),
        calls: 0,
        approximate: false,
        ...(memory && { memory: true }),
        ...(model && { model }),
      };
      byDay.set(key, entry);
    }
    addUsage(entry.usage, e.step);
    entry.calls++;
    entry.approximate ||= approximate;
  });
  return [...byDay.values()];
}

function emptyUsage(): StepUsage {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
}

function addUsage(into: StepUsage, u: StepUsage): void {
  into.inputTokens += u.inputTokens;
  into.outputTokens += u.outputTokens;
  into.cacheReadTokens += u.cacheReadTokens;
  into.cacheWriteTokens += u.cacheWriteTokens;
}

/** Remembers each saved thread's usage until its file changes, so reopening the usage page doesn't reread every thread. */
export class UsageCache {
  private readonly saved = new Map<string, { version: number; entries: UsageEntry[] }>();

  entries(meta: ThreadMeta, version: number, load: () => readonly CoreEvent[]): UsageEntry[] {
    const hit = this.saved.get(meta.id);
    if (hit && hit.version === version && version !== 0) return hit.entries;
    const entries = threadUsage(meta, load());
    this.saved.set(meta.id, { version, entries });
    return entries;
  }

  /** Forgets threads that no longer exist. */
  keep(ids: ReadonlySet<string>): void {
    for (const id of this.saved.keys()) if (!ids.has(id)) this.saved.delete(id);
  }
}
