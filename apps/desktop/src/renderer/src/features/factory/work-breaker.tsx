import type {FactoryBreakerRun} from '@n8n-loop/protocol/host-api/factory';
import {BugIcon, ChevronRightIcon} from 'lucide-react';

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

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

const OUTCOME: Record<
  FactoryBreakerRun['outcome'],
  {
    tone: StatusTone;
    label: (r: FactoryBreakerRun) => string;
    text: (r: FactoryBreakerRun) => string;
  }
> = {
  attacking: {
    tone: 'idle',
    label: () => 'attacking',
    text: r => `Attacking… ${plural(r.lookups?.length ?? 0, 'step')}`,
  },
  broke: {
    tone: 'bad',
    label: r => `broke ${r.breaks?.length ?? 0}`,
    text: r =>
      `Broke it ${plural(r.breaks?.length ?? 0, 'way')}; sent back to Build`,
  },
  held: {
    tone: 'good',
    label: () => 'held',
    text: r =>
      `Couldn't break it · ${plural(r.survived?.length ?? 0, 'attack')} held`,
  },
  failed: {
    tone: 'bad',
    label: () => 'failed',
    text: () => "Couldn't run; the work went on without it",
  },
};

const TONE_TEXT: Record<StatusTone, string> = {
  good: 'text-muted-ink',
  warn: 'text-amber-700 dark:text-amber-400',
  bad: 'text-red-700 dark:text-red-400',
  idle: 'text-muted-ink',
};

const took = (r: FactoryBreakerRun) => {
  if (r.endedAt === null) return null;
  const s = Math.round((r.endedAt - r.at) / 1000);

  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

/** The latest breaker run, when it's worth a line in the list: attacking now, or it failed. */
export function breakerNotice(
  runs: readonly FactoryBreakerRun[] | undefined,
): {tone: StatusTone; text: string} | null {
  const last = runs?.at(-1);
  if (!last) return null;
  if (last.outcome === 'attacking')
    return {tone: 'idle', text: `Breaker attacking, round ${last.round}`};
  if (last.outcome === 'failed')
    return {
      tone: 'bad',
      text: `Breaker failed${last.error ? `: ${last.error}` : ''}`,
    };

  return null;
}

/**
 * The breaker's mark on Prove in the Steps strip: attacking now pulses, a break shows red, a hold a quiet "held". Hover
 * for every round; click to jump to the Breaker section.
 */
export function StepBreaker({
  runs,
}: {
  runs: readonly FactoryBreakerRun[] | undefined;
}) {
  const last = runs?.at(-1);
  if (!last) return null;
  const o = OUTCOME[last.outcome];

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <a
            href="#breaker"
            aria-label={`Breaker: ${o.label(last)}`}
            onClick={e => {
              e.preventDefault();
              document
                .getElementById('breaker')
                ?.scrollIntoView({behavior: 'smooth', block: 'start'});
            }}
            className={cn(
              'ml-0.5 inline-flex items-center gap-1 rounded-(--radius-pill) bg-ink/5 px-1.5 type-caption font-normal hover:bg-ink/10',
              TONE_TEXT[o.tone],
              last.outcome === 'attacking' && 'animate-pulse',
            )}
          />
        }
      >
        <BugIcon size={11} />
        {o.label(last)}
      </TooltipTrigger>
      <TooltipContent className="max-w-80">
        <div className="flex flex-col gap-1">
          <span className="font-medium">
            Breaker{last.model ? ` · ${last.model}` : ''}
          </span>
          {runs!.map(r => (
            <span key={r.at}>
              Round {r.round}: {OUTCOME[r.outcome].text(r).toLowerCase()}
              {r.outcome === 'failed' && r.error ? ` (${r.error})` : ''}
            </span>
          ))}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

/** Every round the breaker attacked this work: what it broke, with the repro, and what it tried that held. */
export function WorkBreaker({runs}: {runs: readonly FactoryBreakerRun[]}) {
  if (runs.length === 0) return null;

  return (
    <SettingsGroup id="breaker" className="scroll-mt-6">
      <SettingsGroupHead>
        <SettingsGroupTitle>Breaker</SettingsGroupTitle>
      </SettingsGroupHead>
      <SettingsCard>
        {[...runs].reverse().map(r => {
          const o = OUTCOME[r.outcome];

          return (
            <ItemRow key={r.at}>
              <ItemMain className="items-start">
                <StatusDot
                  tone={o.tone}
                  pulse={r.outcome === 'attacking'}
                  className="mt-0.5"
                />
                <ItemText>
                  <ItemName>Round {r.round}</ItemName>
                  <ItemDetail>
                    {[o.text(r), r.model, took(r)].filter(Boolean).join(' · ')}
                  </ItemDetail>
                  {r.outcome === 'failed' && r.error && (
                    <p className="mt-1 type-small text-pretty break-words whitespace-pre-wrap text-red-700 dark:text-red-400">
                      {r.error}
                    </p>
                  )}
                  {(r.breaks ?? []).map((b, i) => (
                    <div
                      key={i}
                      className="mt-1.5 flex flex-col gap-0.5 type-small text-muted-ink"
                    >
                      <p className="type-body text-pretty text-body-strong">
                        {b.title}
                      </p>
                      <p className="font-mono text-[11.5px] break-words whitespace-pre-wrap">
                        {b.repro}
                      </p>
                      <p className="text-pretty">
                        <span className="font-medium text-ink">Expected:</span>{' '}
                        {b.expected}
                      </p>
                      <p className="text-pretty break-words whitespace-pre-wrap">
                        <span className="font-medium text-ink">Actual:</span>{' '}
                        {b.actual}
                      </p>
                      {b.evidence && (
                        <p className="font-mono text-[11.5px] text-muted-soft">
                          {b.evidence}
                        </p>
                      )}
                    </div>
                  ))}
                  {r.restored?.length ? (
                    <p className="mt-1 type-small text-amber-700 dark:text-amber-400">
                      Changed {plural(r.restored.length, 'file')} outside its
                      folder; put back.
                    </p>
                  ) : null}
                  <BreakerLog run={r} />
                </ItemText>
              </ItemMain>
            </ItemRow>
          );
        })}
      </SettingsCard>
    </SettingsGroup>
  );
}

/** What it tried that held and every command it ran, folded. */
function BreakerLog({run}: {run: FactoryBreakerRun}) {
  const lookups = run.lookups ?? [];
  const survived = run.survived ?? [];
  if (!lookups.length && !survived.length) return null;

  return (
    <details className="group/breaker mt-1 type-small">
      <summary className="flex cursor-pointer list-none items-center gap-1 text-muted-ink hover:text-ink [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon
          size={12}
          className="shrink-0 transition-[rotate] duration-(--duration-fast) ease-(--ease-out) group-open/breaker:rotate-90"
        />
        {[
          survived.length && `${plural(survived.length, 'attack')} held`,
          lookups.length && plural(lookups.length, 'step'),
          run.report,
        ]
          .filter(Boolean)
          .join(' · ')}
      </summary>
      <div className="mt-1.5 ml-1.5 flex flex-col gap-2 border-hairline border-l pl-3">
        {survived.length > 0 && (
          <ul className="flex flex-col gap-0.5 text-body-strong">
            {survived.map((s, i) => (
              <li key={i} className="text-pretty">
                {s}
              </li>
            ))}
          </ul>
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
  );
}
