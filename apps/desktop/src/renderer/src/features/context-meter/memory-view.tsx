import type {Observation} from '@rokura/protocol';
import type {ModelPricing} from '@rokura/protocol/host-api/types';

import {stepCost, usd} from '@/lib/cost';

import type {MemoryView} from './memory-model';
import {compact, Pill, useOpened} from './parts';

/** The colour observations take in a step's size bar and in their blocks. */
export const MEMORY_COLOR = 'bg-[#3c8f55]';

/**
 * At the top of the turn that switched to observations: why (the cache had expired), and what the model got instead
 * of the earlier messages.
 */
export function ResumeBanner({
  view,
  replacedTokens,
}: {
  view: MemoryView;
  replacedTokens: number;
}) {
  const {resume, observation} = view;

  return (
    <section className="flex flex-col gap-1.5 rounded-[12px] border border-success-soft bg-success-soft/40 px-4 py-3">
      <div className="flex items-center gap-2">
        <span className={`size-2 rounded-[2px] ${MEMORY_COLOR}`} />
        <span className="type-body-strong text-ink">
          Continued from observations
        </span>
        <Pill tone="green">
          ~{compact(replacedTokens)} → {compact(observation.tokens)} tokens
        </Pill>
      </div>
      <p className="m-0 type-small text-body">
        More than 5 minutes had passed since the last model call, so the prompt
        cache had expired. Instead of sending the {resume.from} earlier messages
        again, Roku sent the observations written about them, then the
        conversation from message {resume.from + 1} on. The full history is
        kept; the agent can read it with read_history.
      </p>
      {resume.changed.length > 0 && (
        <p className="m-0 type-caption text-muted-ink">
          The agent was told these files changed since:{' '}
          {resume.changed.join(', ')}
        </p>
      )}
    </section>
  );
}

/** The observations a step's conversation started with, in place of the earlier messages. */
export function ObservationsBlock({
  observation,
  replaced,
}: {
  observation: Observation;
  replaced: number;
}) {
  const [opened, onToggle] = useOpened();

  return (
    <details
      onToggle={onToggle}
      className="group/c rounded-(--radius-control) border border-hairline-soft"
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 type-small [&::-webkit-details-marker]:hidden">
        <span className="text-muted-ink transition-transform group-open/c:rotate-90">
          ›
        </span>
        <span className={`size-2.5 shrink-0 rounded-[3px] ${MEMORY_COLOR}`} />
        <span className="min-w-0 truncate text-ink">Observations</span>
        <Pill tone="green">in place of {replaced} messages</Pill>
        <span className="ml-auto shrink-0 type-caption text-muted-ink tabular-nums">
          {compact(observation.tokens)} tokens
        </span>
      </summary>
      {opened && (
        <div className="px-3 pb-3">
          <ObservationBody observation={observation} />
        </div>
      )}
    </details>
  );
}

/** At the end of a turn the Observer ran after: what it wrote, and whether the Reflector condensed the log. */
export function ObserverCard({
  observation,
  previousTokens,
  pricing,
}: {
  observation: Observation;
  previousTokens: number;
  /** Prices of the model it ran on; null when not listed. */
  pricing: ModelPricing | null;
}) {
  const [opened, onToggle] = useOpened();
  const usage = observation.usage;
  const cost =
    usage && pricing
      ? stepCost({cacheReadTokens: 0, cacheWriteTokens: 0, ...usage}, pricing)
      : null;

  return (
    <details
      onToggle={onToggle}
      className="group rounded-[12px] border border-hairline bg-surface"
    >
      <summary className="flex cursor-pointer list-none flex-col gap-1 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <div className="flex items-baseline justify-between gap-3">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="text-muted-ink transition-transform group-open:rotate-90">
              ›
            </span>
            <span className="type-body-strong text-ink">
              {observation.reflected ? 'Reflector' : 'Observer'}
            </span>
            <span className="truncate type-caption text-muted-ink">
              {observation.reflected
                ? 'rewrote the observations shorter after this message'
                : 'wrote observations of this message'}
            </span>
            {observation.reflected ? (
              <Pill tone="green">reflected</Pill>
            ) : (
              <Pill tone="green">observed</Pill>
            )}
          </span>
          <span className="flex shrink-0 items-baseline gap-2 type-caption text-muted-ink tabular-nums">
            {cost && (
              <span
                title={`${pricing!.modelName}${cost.estimated ? ' · cache prices not listed, estimated' : ''}`}
              >
                {cost.estimated ? '~' : ''}
                {usd(cost.total)} ·
              </span>
            )}
            {usage &&
              `${usage.inputTokens.toLocaleString()} in · ${usage.outputTokens.toLocaleString()} out ·`}
            <span>
              log {compact(previousTokens)} → {compact(observation.tokens)}{' '}
              tokens
            </span>
          </span>
        </div>
        <p className="m-0 pl-4 type-caption text-muted-ink">
          A separate model read{' '}
          {previousTokens ? 'the observations so far and ' : ''}this message's
          conversation and{' '}
          {observation.reflected
            ? 'added to the log, which had grown past 60% of the context window, so it was condensed.'
            : 'added to the log.'}{' '}
          The next message uses them only if it starts after the prompt cache
          has expired.
        </p>
      </summary>
      {opened && (
        <div className="border-hairline-soft border-t p-4">
          <ObservationBody observation={observation} />
        </div>
      )}
    </details>
  );
}

function ObservationBody({observation}: {observation: Observation}) {
  const files = Object.keys(observation.files);

  return (
    <div className="flex flex-col gap-3">
      <Field title="Observations">
        <pre className="m-0 type-caption whitespace-pre-wrap text-body">
          {observation.observations}
        </pre>
      </Field>
      {observation.currentTask && (
        <Field title="Current task">
          <pre className="m-0 type-caption whitespace-pre-wrap text-body">
            {observation.currentTask}
          </pre>
        </Field>
      )}
      {observation.suggestedResponse && (
        <Field title="Suggested response">
          <pre className="m-0 type-caption whitespace-pre-wrap text-body">
            {observation.suggestedResponse}
          </pre>
        </Field>
      )}
      {files.length > 0 && (
        <Field title={`Files it relies on · ${files.length}`}>
          <p className="m-0 font-mono type-caption text-muted-ink">
            {files.join(', ')}
          </p>
        </Field>
      )}
    </div>
  );
}

function Field({title, children}: {title: string; children: React.ReactNode}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="type-caption font-medium text-muted-ink">{title}</span>
      {children}
    </div>
  );
}
