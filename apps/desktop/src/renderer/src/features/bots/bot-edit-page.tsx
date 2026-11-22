import {
  type ApprovalPolicy,
  describeRule,
  type PermissionRule,
} from '@n8n-loop/protocol';
import type {
  Bot,
  BotAccess,
  BotInput,
  BotRoutineInput,
} from '@n8n-loop/protocol/host-api/bots';
import type {Schedule} from '@n8n-loop/protocol/host-api/schedule';
import type {
  ProjectIcon,
  ThreadSummary,
} from '@n8n-loop/protocol/host-api/types';
import {Trash2Icon} from 'lucide-react';
import {useState} from 'react';

import {PlusIcon} from '@/components/icons';
import {Page, PageActions, PageBody} from '@/components/page';
import {
  SettingsCard,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupTitle,
  SettingsHeader,
  SettingsRow,
} from '@/components/settings-group';
import {SettingsSelect} from '@/components/settings-select';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Switch} from '@/components/ui/switch';
import {Textarea} from '@/components/ui/textarea';
import {ServerRow, serverRowActions, useMcpView} from '@/features/mcp';
import {ProjectIconPicker} from '@/features/projects/project-icon';
import {POLICIES} from '@/features/settings/policies';
import {useSettings} from '@/features/settings/use-settings';

import {BotActivityList} from './bot-activity';
import {BotEarlierRuns} from './bot-earlier-runs';

/** An app's one picker: whether the bot has it at all, and how far it may go there. */
const ACCESS: {value: BotAccess | 'off'; label: string; description: string}[] =
  [
    {value: 'off', label: 'Off', description: "Can't use it"},
    {
      value: 'read',
      label: 'Reads only',
      description: 'Looks things up, never changes anything',
    },
    {
      value: 'ask',
      label: 'Asks first',
      description: 'Looks freely, asks you before every change',
    },
    {
      value: 'auto',
      label: 'Does it all',
      description: 'Reads and changes without asking',
    },
  ];

const RULE_DECISIONS = [
  {value: 'allow', label: 'Just do it'},
  {value: 'deny', label: 'Never'},
];

type Freq = Schedule['kind'];

const FREQS: {value: Freq; label: string}[] = [
  {value: 'daily', label: 'Every day'},
  {value: 'weekdays', label: 'Weekdays'},
  {value: 'weekly', label: 'Every week'},
  {value: 'hourly', label: 'Every hour'},
];

const DAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

/** A schedule with the same time (or minute) and day, at another frequency. */
function withFreq(s: Schedule, freq: Freq): Schedule {
  const time = s.kind === 'hourly' ? '09:00' : s.time;

  switch (freq) {
    case 'hourly':
      return {kind: 'hourly', minute: s.kind === 'hourly' ? s.minute : 0};
    case 'weekly':
      return {kind: 'weekly', day: s.kind === 'weekly' ? s.day : 1, time};
    default:
      return {kind: freq, time};
  }
}

interface Draft {
  name: string;
  job: string;
  icon: ProjectIcon | null;
  mcpServers: string[];
  access: Record<string, BotAccess>;
  rules: PermissionRule[];
  folders: string[];
  policy: ApprovalPolicy;
  /** Null until picked here: a new bot then starts on the quick model the host picks. */
  model: string | null;
  routines: BotRoutineInput[];
}

function toDraft(bot: Bot | undefined, start?: BotInput): Draft {
  if (!bot && start)
    return {
      name: start.name,
      job: start.job,
      icon: null,
      mcpServers: start.mcpServers,
      access: start.access ?? {},
      rules: start.rules ?? [],
      folders: start.folders ?? [],
      policy: start.policy,
      model: start.model ?? null,
      routines: start.routines,
    };
  if (!bot)
    return {
      name: '',
      job: '',
      icon: null,
      mcpServers: [],
      access: {},
      rules: [],
      folders: [],
      policy: 'ask',
      model: null,
      routines: [],
    };

  return {
    name: bot.name,
    job: bot.job,
    icon: bot.icon ?? null,
    mcpServers: bot.mcpServers,
    access: bot.access ?? {},
    rules: bot.rules ?? [],
    folders: bot.folders ?? [],
    policy: bot.policy,
    model: bot.model ?? null,
    routines: bot.routines.map(({id, prompt, schedule, enabled}) => ({
      id,
      prompt,
      schedule,
      enabled,
    })),
  };
}

function RoutineRow({
  routine,
  onChange,
  onRemove,
}: {
  routine: BotRoutineInput;
  onChange: (next: BotRoutineInput) => void;
  onRemove: () => void;
}) {
  const s = routine.schedule;

  return (
    <div className="flex flex-col gap-2 py-4 [&+&]:border-t [&+&]:border-hairline-soft">
      <div className="flex items-start gap-2">
        <Textarea
          value={routine.prompt}
          onChange={e => onChange({...routine, prompt: e.target.value})}
          placeholder="What to do, e.g. Brief me on today: my calendar and mail that needs me"
          className="min-h-10 flex-1"
        />
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onRemove}
          aria-label="Remove routine"
        >
          <Trash2Icon size={14} />
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SettingsSelect
          small
          label={FREQS.find(f => f.value === s.kind)!.label}
          value={s.kind}
          onValueChange={v =>
            onChange({...routine, schedule: withFreq(s, v as Freq)})
          }
          options={FREQS}
        />
        {s.kind === 'weekly' && (
          <SettingsSelect
            small
            label={`on ${DAYS[s.day]}`}
            value={String(s.day)}
            onValueChange={v =>
              onChange({...routine, schedule: {...s, day: Number(v)}})
            }
            options={DAYS.map((name, i) => ({value: String(i), label: name}))}
          />
        )}
        {s.kind === 'hourly' ? (
          <SettingsSelect
            small
            label={`at :${String(s.minute).padStart(2, '0')}`}
            value={String(s.minute)}
            onValueChange={v =>
              onChange({...routine, schedule: {...s, minute: Number(v)}})
            }
            options={[0, 15, 30, 45].map(m => ({
              value: String(m),
              label: `:${String(m).padStart(2, '0')} past the hour`,
            }))}
          />
        ) : (
          <Input
            type="time"
            value={s.time}
            onChange={e =>
              e.target.value &&
              onChange({...routine, schedule: {...s, time: e.target.value}})
            }
            className="h-7 w-[104px]"
          />
        )}
        <span className="flex-1" />
        <Switch
          checked={routine.enabled}
          onCheckedChange={enabled => onChange({...routine, enabled})}
          aria-label="Run on schedule"
        />
      </div>
    </div>
  );
}

function AccessPicker({
  app,
  value,
  onChange,
}: {
  app: string;
  value: BotAccess | 'off';
  onChange: (v: BotAccess | 'off') => void;
}) {
  return (
    <SettingsSelect
      small
      aria-label={`What it may do in ${app}`}
      heading={`In ${app}, it…`}
      label={ACCESS.find(a => a.value === value)!.label}
      value={value}
      onValueChange={v => onChange(v as BotAccess | 'off')}
      options={ACCESS}
    />
  );
}

/** Makes a bot or changes one: its name and icon, its job, the apps it can use, how freely it acts, and its routines. */
export function BotEditPage({
  existing,
  start,
  onSave,
  onDelete,
  onCancel,
  threads,
  onOpenThread,
}: {
  /** The bot being changed; undefined for a new one. */
  existing: Bot | undefined;
  /** Every thread, to open the runs of an automation it took over. */
  threads: readonly ThreadSummary[];
  onOpenThread: (id: string) => void;
  /** What a new bot starts from: the draft Loop proposed from the user's description. */
  start?: BotInput;
  onSave: (input: BotInput) => Promise<void>;
  onDelete: (bot: Bot) => void;
  onCancel: () => void;
}) {
  const [d, setD] = useState(() => toDraft(existing, start));
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<Draft>) => setD(prev => ({...prev, ...patch}));
  const {view: mcp, run} = useMcpView();
  const servers = (mcp?.servers ?? []).filter(s => s.state !== 'disabled');
  const isNew = !existing;
  const policy = POLICIES.find(p => p.value === d.policy)!;
  const settings = useSettings();
  const models = settings?.models ?? [];
  // Before one is picked, the model a new bot would start on: the subagent one, else the default.
  const shownModel = models.find(
    m =>
      m.id ===
      (d.model ?? settings?.subagentModelId ?? settings?.defaultModelId),
  );

  const canSave =
    d.name.trim() !== '' && d.routines.every(r => r.prompt.trim() !== '');

  const save = async () => {
    setSaving(true);

    try {
      await onSave({
        name: d.name,
        job: d.job,
        ...(d.icon ? {icon: d.icon} : {}),
        mcpServers: d.mcpServers.filter(n => servers.some(s => s.name === n)),
        access: Object.fromEntries(
          d.mcpServers.map(n => [n, d.access[n] ?? 'ask']),
        ),
        rules: d.rules,
        folders: d.folders,
        policy: d.policy,
        ...(d.model && {model: d.model}),
        routines: d.routines,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Page wide className="flex min-h-full flex-col pb-0">
      <PageBody className="flex-1">
        <SettingsHeader
          onBack={onCancel}
          title={isNew ? 'New bot' : `${existing.name}'s settings`}
          description={
            start && isNew
              ? 'Here is how it would work. Change anything, then add it.'
              : 'Give it a name and describe its job like you would to a new teammate. It reads this before every message.'
          }
        />

        <div className="flex items-center gap-2">
          <ProjectIconPicker value={d.icon} onChange={icon => set({icon})} />
          <Input
            value={d.name}
            onChange={e => set({name: e.target.value})}
            placeholder="Name, e.g. Mira"
            className="h-10 flex-1 type-body font-medium"
            autoFocus={isNew}
          />
        </div>

        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>What's its job?</SettingsGroupTitle>
          </SettingsGroupHead>
          <Textarea
            value={d.job}
            onChange={e => set({job: e.target.value})}
            placeholder="e.g. You're my chief of staff. Keep my calendar sane, draft replies to mail that needs me, and brief me every morning. Keep messages short."
            className="min-h-32"
          />
        </SettingsGroup>

        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>How it acts</SettingsGroupTitle>
          </SettingsGroupHead>
          <SettingsCard>
            <SettingsRow
              title="Its files and commands"
              description={`In its own folder${d.folders.length ? ' and the ones below' : ''}. ${policy.detail}`}
            >
              <SettingsSelect
                icon={<policy.icon size={13} />}
                label={policy.label}
                value={d.policy}
                onValueChange={v => set({policy: v as ApprovalPolicy})}
                options={POLICIES.map(p => ({
                  value: p.value,
                  label: p.label,
                  icon: <p.icon size={13} />,
                }))}
              />
            </SettingsRow>
            {models.length > 0 && (
              <SettingsRow
                title="Model"
                description="What it thinks with. A quick one keeps answers fast."
              >
                <SettingsSelect
                  aria-label="Model"
                  label={shownModel?.name ?? 'Pick a model'}
                  value={shownModel?.id ?? ''}
                  onValueChange={v => set({model: v})}
                  options={models.map(m => ({
                    value: m.id,
                    label: m.name,
                    description: m.providerName,
                  }))}
                />
              </SettingsRow>
            )}
            {d.folders.map(f => (
              <SettingsRow key={f} title="Also works in" description={f}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Stop working in ${f}`}
                  onClick={() => set({folders: d.folders.filter(x => x !== f)})}
                >
                  <Trash2Icon size={14} />
                </Button>
              </SettingsRow>
            ))}
          </SettingsCard>
        </SettingsGroup>

        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle className="flex-1">
              On its own
            </SettingsGroupTitle>
            <Button
              variant="ghost"
              size="xs"
              onClick={() =>
                set({
                  routines: [
                    ...d.routines,
                    {
                      prompt: '',
                      schedule: {kind: 'weekdays', time: '08:00'},
                      enabled: true,
                    },
                  ],
                })
              }
            >
              <PlusIcon size={12} /> Add routine
            </Button>
          </SettingsGroupHead>
          <SettingsCard>
            {d.routines.length === 0 && (
              <p className="py-4 type-small text-muted-ink">
                Routines message the bot on a schedule, and it answers in its
                conversation. Runs need n8n Loop open.
              </p>
            )}
            {d.routines.map((r, i) => (
              <RoutineRow
                key={r.id ?? `new-${i}`}
                routine={r}
                onChange={next =>
                  set({
                    routines: d.routines.map((x, j) => (j === i ? next : x)),
                  })
                }
                onRemove={() =>
                  set({routines: d.routines.filter((_, j) => j !== i)})
                }
              />
            ))}
          </SettingsCard>
        </SettingsGroup>

        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>Apps it can use</SettingsGroupTitle>
          </SettingsGroupHead>
          <SettingsCard>
            {servers.length === 0 && (
              <p className="py-4 type-small text-muted-ink">
                No apps connected yet. Connect them in Settings → MCP servers.
              </p>
            )}
            {servers.map(s => (
              <ServerRow
                key={s.name}
                server={s}
                actions={serverRowActions(s, run, () => {})}
                canSaveSecrets={mcp?.canSaveSecrets}
                idleHint="Connects when the bot needs it"
                trailing={
                  <AccessPicker
                    app={s.name}
                    value={
                      d.mcpServers.includes(s.name)
                        ? (d.access[s.name] ?? 'ask')
                        : 'off'
                    }
                    onChange={v =>
                      set(
                        v === 'off'
                          ? {
                              mcpServers: d.mcpServers.filter(
                                n => n !== s.name,
                              ),
                            }
                          : {
                              mcpServers: d.mcpServers.includes(s.name)
                                ? d.mcpServers
                                : [...d.mcpServers, s.name],
                              access: {...d.access, [s.name]: v},
                            },
                      )
                    }
                  />
                }
              />
            ))}
          </SettingsCard>
        </SettingsGroup>

        {!isNew && (
          <SettingsGroup>
            <SettingsGroupHead>
              <SettingsGroupTitle>Standing answers</SettingsGroupTitle>
            </SettingsGroupHead>
            <SettingsCard>
              {d.rules.length === 0 && (
                <p className="py-4 type-small text-muted-ink">
                  When you tick “Always allow” on one of {existing.name}'s
                  questions, it lands here, for {existing.name} only. Change it
                  to Never to stop it trying.
                </p>
              )}
              {d.rules.map((r, i) => (
                <SettingsRow
                  key={JSON.stringify(r.match)}
                  title={describeRule(r)}
                >
                  <div className="flex items-center gap-1">
                    <SettingsSelect
                      small
                      label={r.decision === 'allow' ? 'Just do it' : 'Never'}
                      value={r.decision}
                      onValueChange={v =>
                        set({
                          rules: d.rules.map((x, j) =>
                            j === i
                              ? {
                                  ...x,
                                  decision: v as PermissionRule['decision'],
                                }
                              : x,
                          ),
                        })
                      }
                      options={RULE_DECISIONS}
                    />
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Forget this answer"
                      onClick={() =>
                        set({rules: d.rules.filter((_, j) => j !== i)})
                      }
                    >
                      <Trash2Icon size={14} />
                    </Button>
                  </div>
                </SettingsRow>
              ))}
            </SettingsCard>
          </SettingsGroup>
        )}

        {existing && (
          <SettingsGroup>
            <SettingsGroupHead>
              <SettingsGroupTitle>What it did</SettingsGroupTitle>
            </SettingsGroupHead>
            <BotActivityList bot={existing} />
          </SettingsGroup>
        )}

        {existing?.earlierRuns?.length ? (
          <SettingsGroup>
            <SettingsGroupHead>
              <SettingsGroupTitle>Runs before it was a bot</SettingsGroupTitle>
            </SettingsGroupHead>
            <BotEarlierRuns
              runs={existing.earlierRuns}
              threads={threads}
              onOpenThread={onOpenThread}
            />
          </SettingsGroup>
        ) : null}

        <PageActions
          data-sticky-footer
          className="sticky bottom-0 z-10 -mx-6 mt-auto bg-surface px-6 py-4 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-6 before:bg-linear-to-t before:from-surface"
        >
          {existing && (
            <Button
              variant="ghost"
              className="mr-auto text-danger"
              onClick={() => onDelete(existing)}
            >
              Delete bot
            </Button>
          )}
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={!canSave || saving} onClick={() => void save()}>
            {isNew ? 'Create bot' : 'Save'}
          </Button>
        </PageActions>
      </PageBody>
    </Page>
  );
}
