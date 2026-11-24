import {
  type ApprovalPolicy,
  describeRule,
  type PermissionRule,
} from '@n8n-loop/protocol';
import {
  BROWSER_APP,
  type Bot,
  type BotAccess,
  type BotFace,
  type BotInput,
  type BotRoutineInput,
  type BotShape,
  accessIn,
  randomBotFace,
  randomBotShape,
} from '@n8n-loop/protocol/host-api/bots';
import type {Schedule} from '@n8n-loop/protocol/host-api/schedule';
import {GlobeIcon, PlayIcon, Trash2Icon} from 'lucide-react';
import {useEffect, useState} from 'react';

import {PlusIcon} from '@/components/icons';
import {
  ItemDetail,
  ItemIcon,
  ItemMain,
  ItemName,
  ItemRow,
  ItemText,
} from '@/components/item-row';
import {Page, PageActions, PageBody} from '@/components/page';
import {
  SettingsCard,
  SettingsHeader,
  SettingsRow,
  SettingsSection,
} from '@/components/settings-group';
import {SettingsSelect} from '@/components/settings-select';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Switch} from '@/components/ui/switch';
import {Textarea} from '@/components/ui/textarea';
import {ServerRow, serverRowActions, useMcpView} from '@/features/mcp';
import {POLICIES} from '@/features/settings/policies';
import {useSettings} from '@/features/settings/use-settings';
import {useLatest} from '@/lib/hooks';

import {BotActivityList} from './bot-activity';
import {BotFacePicker} from './bot-face';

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
  face: BotFace;
  /** Absent: an orb. */
  shape?: BotShape;
  mcpServers: string[];
  access: Record<string, BotAccess>;
  rules: PermissionRule[];
  folders: string[];
  policy: ApprovalPolicy;
  /** Null until picked here: a new bot then starts on the quick model the host picks. */
  model: string | null;
  routines: BotRoutineInput[];
  canCreateBots: boolean;
}

/** The other bots' looks, so a new bot starts on a colour and shape they use least. */
type Taken = readonly Pick<Bot, 'face' | 'shape'>[];

function toDraft(bot: Bot | undefined, taken: Taken, start?: BotInput): Draft {
  const faces = taken.map(b => b.face);
  const shapes = taken.map(b => b.shape);

  if (!bot && start)
    return {
      name: start.name,
      job: start.job,
      face: start.face ?? randomBotFace(faces),
      shape: start.shape ?? randomBotShape(shapes),
      mcpServers: start.mcpServers,
      access: start.access ?? {},
      rules: start.rules ?? [],
      folders: start.folders ?? [],
      policy: start.policy,
      model: start.model ?? null,
      routines: start.routines,
      canCreateBots: start.canCreateBots ?? false,
    };
  if (!bot)
    return {
      name: '',
      job: '',
      face: randomBotFace(faces),
      shape: randomBotShape(shapes),
      mcpServers: [],
      access: {},
      rules: [],
      folders: [],
      policy: 'ask',
      model: null,
      routines: [],
      canCreateBots: false,
    };

  return {
    name: bot.name,
    job: bot.job,
    face: bot.face ?? randomBotFace(faces),
    ...(bot.shape && {shape: bot.shape}),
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
    canCreateBots: bot.canCreateBots ?? false,
  };
}

function RoutineRow({
  routine,
  onChange,
  onRemove,
  onRun,
  cantRun,
}: {
  routine: BotRoutineInput;
  onChange: (next: BotRoutineInput) => void;
  onRemove: () => void;
  /** Sends the saved routine now, whatever its schedule. */
  onRun: () => void;
  /** Why it can't run now: not saved yet, or the bot is busy. */
  cantRun: string | undefined;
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
        {/* Wrapped so the reason still shows on hover while the button is disabled. */}
        <span title={cantRun ?? 'Send it to the bot now'}>
          <Button
            variant="ghost"
            size="xs"
            className="text-muted-ink"
            disabled={cantRun !== undefined}
            onClick={onRun}
          >
            <PlayIcon size={12} />
            Run now
          </Button>
        </span>
        <Switch
          checked={routine.enabled}
          onCheckedChange={enabled => onChange({...routine, enabled})}
          aria-label="Run on schedule"
        />
      </div>
    </div>
  );
}

/** The browser's picker: every bot has it, so it can't be turned off, and opening and reading pages never asks. */
const BROWSER_ACCESS: {value: BotAccess; label: string; description: string}[] =
  [
    {
      value: 'read',
      label: 'Reads only',
      description: 'Opens and reads pages, never clicks or types',
    },
    {
      value: 'ask',
      label: 'Asks first',
      description: 'Reads pages freely, asks you before clicking or typing',
    },
    {
      value: 'auto',
      label: 'Does it all',
      description: 'Reads, clicks and types without asking',
    },
  ];

function AccessPicker({
  app,
  value,
  onChange,
  options = ACCESS,
}: {
  app: string;
  value: BotAccess | 'off';
  onChange: (v: BotAccess | 'off') => void;
  options?: typeof ACCESS;
}) {
  return (
    <SettingsSelect
      small
      aria-label={`What it may do in ${app}`}
      heading={`In ${app}, it…`}
      label={options.find(a => a.value === value)!.label}
      value={value}
      onValueChange={v => onChange(v as BotAccess | 'off')}
      options={options}
    />
  );
}

/** The built-in browser, which every bot has, with how far it may go there. */
function BrowserRow({
  value,
  onChange,
}: {
  value: BotAccess;
  onChange: (v: BotAccess) => void;
}) {
  return (
    <ItemRow>
      <ItemMain>
        <ItemIcon className="border border-hairline-soft bg-surface text-ink">
          <GlobeIcon size={16} />
        </ItemIcon>
        <ItemText>
          <ItemName>Browser</ItemName>
          <ItemDetail>Opening and reading pages never asks</ItemDetail>
        </ItemText>
        <AccessPicker
          app="the browser"
          value={value}
          onChange={v => onChange(v as BotAccess)}
          options={BROWSER_ACCESS}
        />
      </ItemMain>
    </ItemRow>
  );
}

/** Makes a bot or changes one: its name and face, its job, the apps it can use, how freely it acts, and its routines. */
export function BotEditPage({
  existing,
  start,
  onSave,
  onDelete,
  onCancel,
  taken,
  busyReason,
  onRunRoutine,
}: {
  /** The bot being changed; undefined for a new one. */
  existing: Bot | undefined;
  /** The other bots, so a new bot starts on a colour and shape they use least. */
  taken: Taken;
  /** What a new bot starts from: the draft Loop proposed from the user's description. */
  start?: BotInput;
  onSave: (input: BotInput) => Promise<void>;
  onDelete: (bot: Bot) => void;
  onCancel: () => void;
  /** Why the bot can't take a routine now (its conversation is busy), or undefined when it can. */
  busyReason?: string;
  /** Sends a saved routine now, by its id. */
  onRunRoutine?: (routineId: string) => void;
}) {
  const [d, setD] = useState(() => toDraft(existing, taken, start));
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

  // Escape goes back like Back does, wherever focus is (the page usually opens from a menu in the sidebar). In a
  // field it only leaves the field first, so a stray Escape mid-edit doesn't throw the unsaved words away. Menus,
  // pickers and dialogs on the page handle their own Escape and mark it handled.
  const cancel = useLatest(onCancel);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const el = document.activeElement;

      if (
        el instanceof HTMLElement &&
        (el.isContentEditable || el.matches('input, textarea, select'))
      ) {
        el.blur();

        return;
      }

      cancel.current();
    };

    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, [cancel]);

  // A run sends what's saved, so a routine new or reworded here waits for Save rather than running the old words.
  const cantRun = (r: BotRoutineInput): string | undefined => {
    const saved = existing?.routines.find(x => x.id === r.id);
    if (!saved || !onRunRoutine) return 'Save to run it';
    if (saved.prompt.trim() !== r.prompt.trim())
      return 'Save your changes to run it';

    return busyReason;
  };

  const save = async () => {
    setSaving(true);

    try {
      await onSave({
        name: d.name,
        job: d.job,
        face: d.face,
        ...(d.shape && {shape: d.shape}),
        mcpServers: d.mcpServers.filter(n => servers.some(s => s.name === n)),
        access: {
          ...Object.fromEntries(
            d.mcpServers.map(n => [n, d.access[n] ?? 'ask']),
          ),
          // Every bot has the browser, so its access is kept whatever apps it has.
          [BROWSER_APP]: accessIn(d.access, BROWSER_APP),
        },
        rules: d.rules,
        folders: d.folders,
        policy: d.policy,
        ...(d.model && {model: d.model}),
        routines: d.routines,
        ...(d.canCreateBots && {canCreateBots: true}),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    // Laid out like Settings: each section's title in a rail beside its controls, stacking when the window is narrow.
    <Page
      wide
      className="@container/settings flex min-h-full max-w-[1040px] flex-col px-10 pb-0"
    >
      <PageBody className="flex-1 gap-0">
        <SettingsHeader
          onBack={onCancel}
          title={isNew ? 'New bot' : `${existing.name}'s settings`}
          description={
            start && isNew
              ? 'Here is how it would work. Change anything, then add it.'
              : isNew
                ? 'A teammate with a job of its own, the apps it needs, and things it does on a schedule.'
                : 'Its job, what it may do, and what it did.'
          }
        />

        <SettingsSection
          title="Name and job"
          hint="Describe its job like you would to a new teammate. It reads this before every message."
        >
          <div className="flex items-center gap-2">
            <BotFacePicker face={d.face} shape={d.shape} onChange={set} />
            <Input
              value={d.name}
              onChange={e => set({name: e.target.value})}
              placeholder="Name, e.g. Mira"
              aria-label="Name"
              className="h-10 flex-1 type-body font-medium"
              autoFocus={isNew}
            />
          </div>
          <Textarea
            value={d.job}
            onChange={e => set({job: e.target.value})}
            aria-label="Its job"
            placeholder="e.g. You're my chief of staff. Keep my calendar sane, draft replies to mail that needs me, and brief me every morning. Keep messages short."
            className="min-h-32"
          />
        </SettingsSection>

        <SettingsSection
          title="How it acts"
          hint="What it may do in its own folder without asking, and the model it answers with."
        >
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
            <SettingsRow
              title="Makes other bots"
              description="Sets up a new bot when its job calls for one, asking you first unless it may act without asking. Off: only when you ask it to."
            >
              <Switch
                checked={d.canCreateBots}
                onCheckedChange={canCreateBots => set({canCreateBots})}
                aria-label="Makes other bots"
              />
            </SettingsRow>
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
        </SettingsSection>

        <SettingsSection
          title="On its own"
          hint="Routines message the bot on a schedule, and it answers in its conversation. Runs need n8n Loop open."
        >
          <SettingsCard>
            {d.routines.length === 0 && (
              <SettingsRow
                title="No routines yet"
                description="Add one to have it brief you or check on things by itself."
              />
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
                onRun={() => r.id && onRunRoutine?.(r.id)}
                cantRun={cantRun(r)}
              />
            ))}
          </SettingsCard>
          <Button
            variant="ghost"
            size="xs"
            className="self-start"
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
        </SettingsSection>

        <SettingsSection
          title="Apps it can use"
          hint="The browser and the connected apps it may use, and how far it may go in each."
        >
          <SettingsCard>
            <BrowserRow
              value={accessIn(d.access, BROWSER_APP)}
              onChange={v => set({access: {...d.access, [BROWSER_APP]: v}})}
            />
            {servers.length === 0 && (
              <SettingsRow
                className="border-t border-hairline-soft"
                title="No apps connected yet"
                description="Connect them in Settings → MCP servers."
              />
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
        </SettingsSection>

        {!isNew && (
          <SettingsSection
            title="Standing answers"
            hint={`Actions ${existing.name} may always take, or never, without asking. For ${existing.name} only.`}
          >
            <SettingsCard>
              {d.rules.length === 0 && (
                <SettingsRow
                  title="None yet"
                  description={`Tick “Always allow” when ${existing.name} asks to add one.`}
                />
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
          </SettingsSection>
        )}

        {existing && (
          <SettingsSection
            title="What it did"
            hint="What it did and tried in its conversation, newest first."
          >
            <BotActivityList bot={existing} />
          </SettingsSection>
        )}

        <PageActions
          data-sticky-footer
          className="sticky bottom-0 z-10 -mx-10 mt-auto bg-surface px-10 py-4 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-6 before:bg-linear-to-t before:from-surface"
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
