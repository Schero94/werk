import type {ThreadContext} from '@shared/types';
import {useMemo} from 'react';

import {cn} from '@/lib/utils';

import type {Activity, BlockSection, Position} from './context-model';
import {approx, Collapsible, Pill, Section, where} from './parts';

/** Sections Rokura sends once, at the start, and never updates. */
const SNAPSHOTS = new Set(['Top-level entries', 'Git status']);

/**
 * What Rokura told the model besides the conversation: the system prompt, the context block the conversation started
 * with, and the reminders since, merged into what the model knew as of the selected message.
 */
export function ToldPanel({
  context,
  activity,
  turn,
  onSelectTurn,
}: {
  context: ThreadContext;
  activity: readonly Activity[];
  turn: number;
  onSelectTurn?: (turn: number) => void;
}) {
  const start = activity.find(a => a.kind === 'context');
  const reminders = activity.filter(
    (a): a is Extract<Activity, {kind: 'reminder'}> => a.kind === 'reminder',
  );
  const known = useMemo(() => knownAt(activity, turn), [activity, turn]);

  return (
    <div className="flex flex-col gap-6">
      <Section
        title="System prompt"
        hint="Who the agent is, how it works and fixed guidance for its tools. The same for every thread and step, so it stays in the prompt cache."
      >
        <Collapsible title="System prompt" meta={approx(context.system.length)}>
          <pre className="m-0 type-caption whitespace-pre-wrap text-body">
            {context.system}
          </pre>
        </Collapsible>
      </Section>

      <Section
        title="What the model knew as of this message"
        hint={
          start
            ? `The context block from ${where(start).toLowerCase()}, with every reminder up to this message applied.`
            : undefined
        }
      >
        {!start || start.turn > turn ? (
          <p className="m-0 type-small text-muted-ink">
            {start
              ? 'The context block comes with a later message.'
              : 'This thread has no context block: it started before Roku sent one, when the system prompt carried the environment.'}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {known.sections.map(s => (
              <Collapsible
                key={s.title}
                title={s.title}
                badge={
                  SNAPSHOTS.has(s.title) ? (
                    <Pill>snapshot from the start</Pill>
                  ) : s.from && s.from !== start ? (
                    <Pill tone="blue">
                      updated in {where(s.from).toLowerCase()}
                    </Pill>
                  ) : undefined
                }
                meta={approx(s.body.length)}
              >
                <pre className="m-0 type-caption whitespace-pre-wrap text-body">
                  {s.body}
                </pre>
              </Collapsible>
            ))}
          </div>
        )}
      </Section>

      <Section
        title="Reminders"
        hint="What Roku told the model as things changed: settings, skills or servers, files the user changed between turns, a filling context window, the turn's last model calls. Later messages are dimmed."
      >
        {reminders.length === 0 ? (
          <p className="m-0 type-small text-muted-ink">
            No reminders in this thread yet.
          </p>
        ) : (
          <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
            {reminders.map((r, i) => (
              <li
                // oxlint-disable-next-line react/no-array-index-key -- activity never reorders
                key={i}
                className={cn(
                  'flex items-start gap-3',
                  r.turn > turn && 'opacity-45',
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelectTurn?.(r.turn)}
                  className={cn(
                    'w-36 shrink-0 cursor-pointer pt-2 text-left type-caption tabular-nums hover:text-ink',
                    r.turn === turn ? 'font-medium text-ink' : 'text-muted-ink',
                  )}
                >
                  {where(r)}
                </button>
                <div className="min-w-0 flex-1">
                  <ReminderView reminder={r} />
                </div>
              </li>
            ))}
          </ol>
        )}
      </Section>
    </div>
  );
}

/** One reminder: what it was about at a glance, and all of it when opened. */
export function ReminderView({
  reminder: r,
}: {
  reminder: Extract<Activity, {kind: 'reminder'}>;
}) {
  const about = [
    ...r.block.sections.map(s => s.title),
    ...r.block.notes.map(noteTopic),
  ];
  return (
    <Collapsible
      title={about.join(' · ') || 'Reminder'}
      badge={
        <Pill>{r.onResult ? 'on a tool result' : 'with the message'}</Pill>
      }
      meta={approx(r.block.chars)}
    >
      <div className="flex flex-col gap-2">
        {r.block.notes.map(n => (
          <p key={n} className="m-0 type-caption whitespace-pre-wrap text-body">
            {n}
          </p>
        ))}
        {r.block.sections.map(s => (
          <div key={s.title}>
            <p className="m-0 type-caption font-medium text-ink">{s.title}</p>
            <pre className="m-0 type-caption whitespace-pre-wrap text-body">
              {s.body}
            </pre>
          </div>
        ))}
      </div>
    </Collapsible>
  );
}

/** A note's subject in a few words, from how Rokura words them. */
export function noteTopic(note: string): string {
  if (note.startsWith('Since your last turn')) return 'Files changed outside';
  if (/context window/.test(note)) return 'Context window';
  if (/model calls are left/.test(note)) return 'Last model calls';
  return note.split(/[.:\n]/)[0]!.slice(0, 60);
}

/** The context as of `turn`: the first block's sections, each replaced by the latest reminder that gave it. */
function knownAt(activity: readonly Activity[], turn: number) {
  const sections = new Map<string, BlockSection & {from?: Position}>();
  for (const a of activity) {
    if (a.turn > turn) break;
    if (a.kind !== 'context' && a.kind !== 'reminder') continue;
    for (const s of a.block.sections) {
      if (s.body === 'No longer applies.') sections.delete(s.title);
      else sections.set(s.title, {...s, from: a});
    }
  }
  return {sections: [...sections.values()]};
}
