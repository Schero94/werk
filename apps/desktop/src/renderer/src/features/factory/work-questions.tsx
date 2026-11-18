import {
  FACTORY_STEPS,
  type FactoryQuestion,
} from '@n8n-loop/protocol/host-api/factory';

import {ItemRow} from '@/components/item-row';
import {
  SettingsCard,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupTitle,
} from '@/components/settings-group';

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
