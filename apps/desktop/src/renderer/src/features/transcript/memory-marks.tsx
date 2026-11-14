import type {
  MemoryLearned,
  MemoryScope,
  RecalledEntry,
} from '@n8n-loop/protocol';
import {useCallback, useEffect, useState} from 'react';

import {BrainIcon, SparkIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';
import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';

/**
 * Long-term memory at work, shown where it happened: what a turn was given from memory ("Used"), and what the thread
 * taught it ("Learned"). Both sit in the turn's footer as quiet chips that open a list, each row with the one thing
 * the user may want to do about it: say it didn't belong, or take it back.
 */

const CHIP =
  'flex cursor-pointer items-center gap-1.5 rounded-(--radius-sm) px-1.5 py-1 type-caption text-muted-soft transition-colors duration-(--duration-fast) ease-(--ease-out) hover:bg-surface-card hover:text-muted-ink data-popup-open:bg-surface-card data-popup-open:text-muted-ink';

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** Whose memory an entry is in, as the Memory page names the places. */
const placeOf = (scope: MemoryScope) =>
  scope.kind === 'user'
    ? 'Yours'
    : scope.kind === 'system'
      ? scope.name
      : 'This project';

const WHERE: Record<string, string> = {yours: 'Yours', project: 'This project'};

function Row({
  text,
  where,
  inferred,
  note,
  children,
}: {
  text: string;
  where: string;
  inferred?: boolean;
  /** Said instead of the action once it's done. */
  note?: string;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 border-t border-hairline-soft py-2 first:border-t-0 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <div className="type-small text-ink">{text}</div>
        <div className="type-caption text-muted-soft">
          {where}
          {inferred && ' · inferred from how you work'}
        </div>
      </div>
      {note ? (
        <span className="shrink-0 py-1 type-caption text-muted-soft">
          {note}
        </span>
      ) : (
        children
      )}
    </li>
  );
}

/** What the agent was given from long-term memory during a turn, because its work touched it. */
export function UsedChip({
  threadId,
  entries,
}: {
  threadId: string;
  entries: RecalledEntry[];
}) {
  // What the user said didn't belong, for as long as the thread stays open; memory keeps the count.
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());

  const dismiss = (id: string) => {
    setDismissed(prev => new Set(prev).add(id));
    void host.memoryNotRelevant(threadId, id).catch(() =>
      setDismissed(prev => {
        const next = new Set(prev);
        next.delete(id);

        return next;
      }),
    );
  };

  return (
    <Popover>
      <PopoverTrigger render={<button type="button" className={CHIP} />}>
        <BrainIcon size={12} className="shrink-0 opacity-70" />
        <span>Used {count(entries.length, 'memory', 'memories')}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96">
        <div className="flex flex-col gap-2">
          <div className="type-small font-medium text-ink">
            Brought up from memory
          </div>
          <p className="type-caption text-muted-ink">
            Given to the agent in this turn because your message or its work
            touched on them. Each comes up once in a thread.
          </p>
          <ul className="flex flex-col">
            {entries.map(e => (
              <Row
                key={e.id}
                text={e.text}
                where={WHERE[e.where] ?? e.where}
                inferred={e.inferred}
                note={
                  dismissed.has(e.id) ? 'Will come up less often' : undefined
                }
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="shrink-0"
                  onClick={() => dismiss(e.id)}
                >
                  Not relevant
                </Button>
              </Row>
            ))}
          </ul>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** What a turn taught long-term memory: saved by the agent during it, or noticed in the background after it. */
export function LearnedChip({learned}: {learned: MemoryLearned[]}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const undo = (l: MemoryLearned) => {
    setBusy(l.entryId);
    setError(null);
    // The list comes back without it once memory says it changed.
    void host
      .memoryUndo(l.entryId, l.version)
      .catch(err => setError(ipcErrorMessage(err)))
      .finally(() => setBusy(null));
  };

  return (
    <Popover>
      <PopoverTrigger render={<button type="button" className={CHIP} />}>
        <SparkIcon size={12} className="shrink-0 opacity-70" />
        <span>Learned {count(learned.length, 'thing', 'things')}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96">
        <div className="flex flex-col gap-2">
          <div className="type-small font-medium text-ink">
            Learned from this turn
          </div>
          <p className="type-caption text-muted-ink">
            Kept in memory for later threads. Undo takes one back, and it
            isn&apos;t suggested again.
          </p>
          <ul className="flex flex-col">
            {learned.map(l => (
              <Row
                key={l.entryId}
                text={l.text}
                where={`${placeOf(l.scope)}${l.kind === 'updated' ? ' · updated' : ''}`}
                inferred={l.inferred}
                note={l.current ? undefined : 'Changed since'}
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="shrink-0"
                  disabled={busy !== null}
                  onClick={() => undo(l)}
                >
                  {busy === l.entryId ? 'Undoing…' : 'Undo'}
                </Button>
              </Row>
            ))}
          </ul>
          {error && <div className="type-caption text-danger">{error}</div>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** What the thread taught long-term memory so far, kept current as memory changes; empty without a thread. */
export function useLearned(threadId: string | null): MemoryLearned[] {
  const [learned, setLearned] = useState<MemoryLearned[]>([]);

  const load = useCallback(() => {
    if (!threadId) {
      setLearned([]);

      return () => {};
    }

    let live = true;
    host
      .memoryLearned(threadId)
      .then(next => live && setLearned(next))
      .catch(() => live && setLearned([]));

    return () => {
      live = false;
    };
  }, [threadId]);

  useEffect(() => {
    let cancel = load();
    const off = host.onMemoryChanged(() => {
      cancel();
      cancel = load();
    });

    return () => {
      cancel();
      off();
    };
  }, [load]);

  return learned;
}
