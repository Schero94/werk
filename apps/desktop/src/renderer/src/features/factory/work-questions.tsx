import {
  FACTORY_STEPS,
  type FactoryQuestion,
  type FactoryQuestionerRun,
  type FactoryStep,
} from '@n8n-loop/protocol/host-api/factory';
import {ChevronRightIcon, MessageCircleQuestionMarkIcon} from 'lucide-react';

import {
  ItemDetail,
  ItemMain,
  ItemName,
  ItemRow,
  ItemText,
} from '@/components/item-row';
import {
  SettingsCard,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupTitle,
} from '@/components/settings-group';
import {StatusDot, type StatusTone} from '@/components/status-dot';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {cn} from '@/lib/utils';

const STATUS: Record<
  NonNullable<FactoryQuestion['status']>,
  {label: string; className: string}
> = {
  open: {label: 'open', className: 'text-amber-700 dark:text-amber-400'},
  closed: {
    label: 'settled',
    className: 'text-emerald-700 dark:text-emerald-400',
  },
  overruled: {
    label: 'agent moved on',
    className: 'text-amber-700 dark:text-amber-400',
  },
};

const stepName = (step: FactoryStep) =>
  FACTORY_STEPS.find(s => s.key === step)?.label ?? step;

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

const OUTCOME: Record<
  FactoryQuestionerRun['outcome'],
  {tone: StatusTone; text: (r: FactoryQuestionerRun) => string}
> = {
  reading: {
    tone: 'idle',
    text: r =>
      researching(r)
        ? `Researching… ${plural(r.lookups?.length ?? 0, 'lookup')}`
        : 'Reading…',
  },
  asked: {
    tone: 'warn',
    text: r => `Asked ${plural(r.count ?? 0, 'question')}`,
  },
  clear: {tone: 'good', text: () => 'Nothing to ask'},
  'followed-up': {
    tone: 'warn',
    text: r => `Followed up on ${plural(r.count ?? 0, 'answer')}`,
  },
  satisfied: {tone: 'good', text: () => 'Satisfied with the answers'},
  failed: {
    tone: 'bad',
    text: () => "Couldn't run; the step went on without it",
  },
};

/** Still looking things up, before it reads the step itself. Only a first read researches. */
const researching = (r: FactoryQuestionerRun) =>
  r.outcome === 'reading' &&
  r.kind === 'ask' &&
  r.research === undefined &&
  r.researchError === undefined;

/** Where its research looked, services first, e.g. "linear, notion, workspace". */
const lookedIn = (r: FactoryQuestionerRun) => {
  const where = [...new Set((r.lookups ?? []).map(l => l.service))];

  return where.sort(
    (a, b) =>
      Number(a === 'workspace') - Number(b === 'workspace') ||
      a.localeCompare(b),
  );
};

const took = (r: FactoryQuestionerRun) => {
  if (r.endedAt === null) return null;
  const s = Math.round((r.endedAt - r.at) / 1000);

  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

/**
 * The latest questioner run on a piece of work, when it's worth a line in the list: one reading now, or one that failed.
 * A failed questioner never holds the work, so without this the step just goes on and no one knows it wasn't read.
 */
export function questionerNotice(
  runs: readonly FactoryQuestionerRun[] | undefined,
): {tone: StatusTone; text: string} | null {
  const last = runs?.at(-1);
  if (!last) return null;

  if (last.outcome === 'reading') {
    const where = lookedIn(last);

    return {
      tone: 'idle',
      text: researching(last)
        ? `Questioner researching ${stepName(last.step)}${where.length ? ` in ${where.join(', ')}` : ''}`
        : `Questioner reading ${stepName(last.step)}`,
    };
  }

  if (last.outcome === 'failed')
    return {
      tone: 'bad',
      text: `Questioner failed on ${stepName(last.step)}${last.error ? `: ${last.error}` : ''}`,
    };

  return null;
}

const TONE_TEXT: Record<StatusTone, string> = {
  good: 'text-muted-ink',
  warn: 'text-amber-700 dark:text-amber-400',
  bad: 'text-red-700 dark:text-red-400',
  idle: 'text-muted-ink',
};

/**
 * The questioner's mark on one step in the Steps strip: whether a questioner stepped in there, and how it's going.
 * Reading now pulses; open questions show their count; settled ones a quieter count; a failure shows in red. Hover for
 * every time it was sent; click to jump to the Questioners section.
 */
export function StepQuestioner({
  step,
  runs,
  questions,
}: {
  step: FactoryStep;
  runs: readonly FactoryQuestionerRun[] | undefined;
  questions: readonly FactoryQuestion[] | undefined;
}) {
  const mine = (runs ?? []).filter(r => r.step === step);
  const last = mine.at(-1);
  if (!last) return null;

  const asked = (questions ?? []).filter(q => q.step === step);
  const open = asked.filter(q => (q.status ?? 'open') === 'open').length;

  const {tone, label} =
    last.outcome === 'reading'
      ? {
          tone: 'idle' as const,
          label: researching(last) ? 'researching' : 'reading',
        }
      : last.outcome === 'failed'
        ? {tone: 'bad' as const, label: 'failed'}
        : open > 0
          ? {tone: 'warn' as const, label: `${open} open`}
          : asked.length > 0
            ? {tone: 'good' as const, label: `${asked.length} settled`}
            : {tone: 'good' as const, label: 'clear'};

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <a
            href="#questioners"
            aria-label={`Questioner on ${stepName(step)}: ${label}`}
            onClick={e => {
              e.preventDefault();
              document
                .getElementById('questioners')
                ?.scrollIntoView({behavior: 'smooth', block: 'start'});
            }}
            className={cn(
              'ml-0.5 inline-flex items-center gap-1 rounded-(--radius-pill) bg-ink/5 px-1.5 type-caption font-normal hover:bg-ink/10',
              TONE_TEXT[tone],
              last.outcome === 'reading' && 'animate-pulse',
            )}
          />
        }
      >
        <MessageCircleQuestionMarkIcon size={11} />
        {label}
      </TooltipTrigger>
      <TooltipContent className="max-w-80">
        <div className="flex flex-col gap-1">
          <span className="font-medium">
            Questioner on {stepName(step)}
            {last.model ? ` · ${last.model}` : ''}
          </span>
          {mine.map(r => (
            <span key={`${r.at}-${r.kind}`}>
              {r.kind === 'ask' ? 'Read the step' : 'Read the answers'}:{' '}
              {OUTCOME[r.outcome].text(r).toLowerCase()}
              {r.outcome === 'failed' && r.error ? ` (${r.error})` : ''}
              {lookedIn(r).length > 0 &&
                ` · looked in ${lookedIn(r).join(', ')}`}
            </span>
          ))}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Every time the host sent a questioner to read this work: which step, on what model, what it came back with, and why
 * it failed when it did.
 */
export function WorkQuestioners({
  runs,
}: {
  runs: readonly FactoryQuestionerRun[];
}) {
  if (runs.length === 0) return null;

  return (
    <SettingsGroup id="questioners" className="scroll-mt-6">
      <SettingsGroupHead>
        <SettingsGroupTitle>Questioners</SettingsGroupTitle>
      </SettingsGroupHead>
      <SettingsCard>
        {[...runs].reverse().map(r => {
          const o = OUTCOME[r.outcome];
          const time = took(r);

          return (
            <ItemRow key={`${r.at}-${r.kind}`}>
              <ItemMain className="items-start">
                <StatusDot
                  tone={o.tone}
                  pulse={r.outcome === 'reading'}
                  className="mt-0.5"
                />
                <ItemText>
                  <ItemName>
                    {stepName(r.step)} ·{' '}
                    {r.kind === 'ask' ? 'read the step' : 'read the answers'}
                  </ItemName>
                  <ItemDetail>
                    {[o.text(r), r.model, time].filter(Boolean).join(' · ')}
                  </ItemDetail>
                  {r.outcome === 'failed' && r.error && (
                    <p className="mt-1 type-small text-pretty break-words whitespace-pre-wrap text-red-700 dark:text-red-400">
                      {r.error}
                    </p>
                  )}
                  <QuestionerResearch run={r} />
                </ItemText>
              </ItemMain>
            </ItemRow>
          );
        })}
      </SettingsCard>
    </SettingsGroup>
  );
}

/**
 * What a questioner's research looked at and found, folded: where it looked on one line, and the report and every
 * lookup when opened. A research that stopped short says so; the questioner then asked from the work alone.
 */
function QuestionerResearch({run}: {run: FactoryQuestionerRun}) {
  const lookups = run.lookups ?? [];
  const where = lookedIn(run);
  if (!lookups.length && !run.research && !run.researchError) return null;

  return (
    <div className="mt-1 flex flex-col gap-1 type-small">
      {run.researchError && (
        <p className="text-pretty break-words text-amber-700 dark:text-amber-400">
          {run.researchError}. It asked from the work alone.
        </p>
      )}
      <details className="group/research">
        <summary className="flex cursor-pointer list-none items-center gap-1 text-muted-ink hover:text-ink [&::-webkit-details-marker]:hidden">
          <ChevronRightIcon
            size={12}
            className="shrink-0 transition-[rotate] duration-(--duration-fast) ease-(--ease-out) group-open/research:rotate-90"
          />
          {researching(run) ? 'Researching' : 'Researched'}
          {where.length > 0 && ` in ${where.join(', ')}`} ·{' '}
          {plural(lookups.length, 'lookup')}
        </summary>
        <div className="mt-1.5 ml-1.5 flex flex-col gap-2 border-hairline border-l pl-3">
          {run.research && (
            <p className="text-pretty break-words whitespace-pre-wrap text-body-strong">
              {run.research}
            </p>
          )}
          {lookups.length > 0 && (
            <ul className="flex flex-col gap-0.5 font-mono text-[11.5px] text-muted-ink">
              {lookups.map((l, i) => (
                <li key={i} className="truncate">
                  <span className="text-muted-soft">{l.service}</span> {l.what}
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
    </div>
  );
}

/**
 * What the questioners asked about a piece of work and how each exchange ended. The questioner advises; the agent
 * decides, so a question it moved on over shows its reason.
 */
export function WorkQuestions({
  questions,
}: {
  questions: readonly FactoryQuestion[];
}) {
  if (questions.length === 0) return null;

  return (
    <SettingsGroup>
      <SettingsGroupHead>
        <SettingsGroupTitle>Questions</SettingsGroupTitle>
      </SettingsGroupHead>
      <SettingsCard>
        {questions.map(q => {
          const status = STATUS[q.status ?? 'open'];

          return (
            <ItemRow key={q.id}>
              <div className="flex min-w-0 flex-col gap-1 py-0.5">
                <span className="flex flex-wrap items-center gap-x-1.5 type-caption text-muted-ink">
                  <span className="font-medium text-ink">
                    {FACTORY_STEPS.find(s => s.key === q.step)?.label}
                  </span>
                  {q.must && <span>· must answer</span>}
                  <span className={status.className}>· {status.label}</span>
                  {q.changed && (
                    <span className="text-emerald-700 dark:text-emerald-400">
                      · changed the work
                    </span>
                  )}
                  {q.claimedChanged && !q.changed && (
                    <span className="text-muted-soft">
                      · said it changed the work; nothing moved
                    </span>
                  )}
                </span>
                <p className="type-body text-pretty text-body-strong">
                  {q.text}
                </p>
                {(q.turns ?? []).map((t, i) => (
                  <p
                    key={`${t.at}-${i}`}
                    className="type-small text-pretty whitespace-pre-wrap text-muted-ink"
                  >
                    <span className="font-medium text-ink">
                      {t.from === 'agent' ? 'Agent' : 'Questioner'}:
                    </span>{' '}
                    {t.text}
                  </p>
                ))}
                {q.status === 'overruled' && q.overruledWhy && (
                  <p className="type-small text-pretty text-muted-ink">
                    <span className="font-medium text-ink">Moved on:</span>{' '}
                    {q.overruledWhy}
                  </p>
                )}
              </div>
            </ItemRow>
          );
        })}
      </SettingsCard>
    </SettingsGroup>
  );
}
