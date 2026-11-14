import type {ApprovalPolicy, ModelSummary} from '@n8n-loop/protocol';
import {
  type Automation,
  type AutomationInput,
  type AutomationSchedule,
  nextRunAt,
} from '@n8n-loop/protocol/host-api/automations';
import type {Project} from '@n8n-loop/protocol/host-api/types';
import {useState} from 'react';

import {ChipSelect} from '@/components/chip-select';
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
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupHint,
  SettingsGroupTitle,
  SettingsHeader,
  SettingsRow,
} from '@/components/settings-group';
import {SettingsSelect} from '@/components/settings-select';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Switch} from '@/components/ui/switch';
import {Textarea} from '@/components/ui/textarea';
import {McpLogo, useMcpView} from '@/features/mcp';
import {ProjectGlyph} from '@/features/projects';
import {POLICIES} from '@/features/settings';
import {cn} from '@/lib/utils';

import {IDEAS, modelName, policyOf, upcoming} from './parts';

type Freq = AutomationSchedule['kind'];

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

/** The form's own shape: every schedule field at once, so switching the frequency keeps the time and day. */
interface Draft extends Omit<AutomationInput, 'schedule'> {
  freq: Freq;
  time: string;
  day: number;
  minute: number;
}

function toDraft(a: AutomationInput): Draft {
  const s = a.schedule;

  return {
    ...a,
    freq: s.kind,
    time: s.kind === 'hourly' ? '09:00' : s.time,
    day: s.kind === 'weekly' ? s.day : 1,
    minute: s.kind === 'hourly' ? s.minute : 0,
  };
}

function scheduleOf(d: Draft): AutomationSchedule {
  switch (d.freq) {
    case 'hourly':
      return {kind: 'hourly', minute: d.minute};
    case 'weekly':
      return {kind: 'weekly', day: d.day, time: d.time};
    default:
      return {kind: d.freq, time: d.time};
  }
}

function toInput(d: Draft): AutomationInput {
  const {
    name,
    prompt,
    projectId,
    modelId,
    policy,
    mcpServers,
    enabled,
    notify,
  } = d;

  return {
    name,
    prompt,
    projectId,
    modelId,
    policy,
    mcpServers,
    enabled,
    notify,
    schedule: scheduleOf(d),
  };
}

/** A new automation: blank, or filled from an idea, in the project the user is in. */
export function newAutomation(
  projectId: string,
  idea: number | undefined,
): AutomationInput {
  const from = idea === undefined ? undefined : IDEAS[idea];

  return {
    name: from?.name ?? '',
    prompt: from?.prompt ?? '',
    projectId,
    modelId: null,
    // Nobody watches a run: ask by default, so anything that changes things waits in the Inbox.
    policy: 'ask',
    mcpServers: from ? from.mcpServers : null,
    schedule: from?.schedule ?? {kind: 'weekdays', time: '08:00'},
    enabled: true,
    notify: true,
  };
}

export function EditPage({
  initial,
  existing,
  projects,
  models,
  defaultModelId,
  onSave,
  onCancel,
}: {
  initial: AutomationInput;
  /** The automation being edited; undefined for a new one. */
  existing: Automation | undefined;
  projects: readonly Project[];
  models: readonly ModelSummary[];
  defaultModelId: string | null;
  onSave: (input: AutomationInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [d, setD] = useState(() => toDraft(initial));
  const [saving, setSaving] = useState(false);
  const [now] = useState(Date.now);
  const set = (patch: Partial<Draft>) => setD(prev => ({...prev, ...patch}));
  const {view: mcp} = useMcpView();
  const servers = (mcp?.servers ?? []).filter(s => s.state !== 'disabled');
  const policy = policyOf(d.policy);
  const project = projects.find(p => p.id === d.projectId);
  const isNew = !existing;
  const canSave =
    d.name.trim() !== '' && d.prompt.trim() !== '' && Boolean(project);

  const next = nextRunAt(scheduleOf(d), now);

  // An idea names servers the user may not have; keep the ones they do.
  const picked = d.mcpServers;

  const save = async () => {
    setSaving(true);

    try {
      const input = toInput(d);
      await onSave(
        picked && mcp
          ? {
              ...input,
              mcpServers: picked.filter(n =>
                mcp.servers.some(s => s.name === n),
              ),
            }
          : input,
      );
    } finally {
      setSaving(false);
    }
  };

  const modelOptions = [
    {value: 'default', label: modelName(models, null, defaultModelId)},
    ...models.map(m => ({value: m.id, label: m.name})),
  ];

  return (
    <Page wide>
      <PageBody>
        <SettingsHeader
          title={isNew ? 'New automation' : `Edit ${existing.name}`}
          description="Write it like a message to an agent. It runs on its own, on the schedule you pick."
          crumbs={[
            {label: 'Automations', onClick: onCancel},
            {label: isNew ? 'New' : existing.name},
          ]}
        />

        <Input
          value={d.name}
          onChange={e => set({name: e.target.value})}
          placeholder="Name, e.g. Morning brief"
          className="h-10 type-body font-medium"
          autoFocus={isNew && !d.name}
        />

        {/* A text field in a card, like adding a memory; the composer's own pickers below it. */}
        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>What should the agent do?</SettingsGroupTitle>
          </SettingsGroupHead>
          <SettingsCard className="gap-3 py-4">
            <Textarea
              value={d.prompt}
              onChange={e => set({prompt: e.target.value})}
              rows={4}
              placeholder="Check my Linear issues and Slack mentions and give me a short brief…"
            />
            <div className="flex items-center gap-1">
              <ChipSelect
                tooltip="Model"
                label={modelName(models, d.modelId, defaultModelId)}
                value={d.modelId ?? 'default'}
                onValueChange={v => set({modelId: v === 'default' ? null : v})}
                options={modelOptions}
              />
              <ChipSelect
                tooltip="Approvals"
                icon={<policy.icon size={12} />}
                label={policy.label}
                value={d.policy}
                onValueChange={v => set({policy: v as ApprovalPolicy})}
                heading="Nobody's watching a run. What may it do on its own?"
                options={POLICIES.map(p => ({
                  value: p.value,
                  label: p.label,
                  description: p.detail,
                  icon: <p.icon size={12} />,
                  danger: p.value === 'yolo',
                }))}
              />
              <span className="flex-1" />
              <span className="pr-1 type-caption text-muted-soft">
                {d.policy === 'read-only'
                  ? "Can look, can't change anything"
                  : d.policy === 'yolo'
                    ? 'Runs everything unasked'
                    : 'Waits in your Inbox when it needs approval'}
              </span>
            </div>
          </SettingsCard>
        </SettingsGroup>

        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>When and where</SettingsGroupTitle>
          </SettingsGroupHead>
          <SettingsCard>
            <SettingsRow
              title="Repeats"
              description={`Next run ${upcoming(next)}, on this computer's clock. Runs need n8n Loop open; one missed while it's closed runs when it opens.`}
            >
              <SettingsSelect
                label={FREQS.find(f => f.value === d.freq)!.label}
                value={d.freq}
                onValueChange={v => set({freq: v as Freq})}
                options={FREQS}
              />
              {d.freq === 'weekly' && (
                <SettingsSelect
                  label={`on ${DAYS[d.day]}`}
                  value={String(d.day)}
                  onValueChange={v => set({day: Number(v)})}
                  options={DAYS.map((name, i) => ({
                    value: String(i),
                    label: name,
                  }))}
                />
              )}
              {d.freq === 'hourly' ? (
                <SettingsSelect
                  label={`at :${String(d.minute).padStart(2, '0')}`}
                  value={String(d.minute)}
                  onValueChange={v => set({minute: Number(v)})}
                  options={[0, 15, 30, 45].map(m => ({
                    value: String(m),
                    label: `:${String(m).padStart(2, '0')} past the hour`,
                  }))}
                />
              ) : (
                <Input
                  type="time"
                  value={d.time}
                  onChange={e => e.target.value && set({time: e.target.value})}
                  className="h-8 w-[104px]"
                />
              )}
            </SettingsRow>
            <SettingsRow
              title="Project"
              description={
                project
                  ? `Works in ${project.name}'s code and instructions. Runs show up in its threads.`
                  : 'Pick the project its runs work in.'
              }
            >
              <SettingsSelect
                icon={
                  project ? (
                    <ProjectGlyph icon={project.icon} size={13} />
                  ) : undefined
                }
                label={project ? project.name : 'Pick a project'}
                value={d.projectId}
                onValueChange={v => set({projectId: v})}
                options={projects.map(p => ({
                  value: p.id,
                  label: p.name,
                  icon: <ProjectGlyph icon={p.icon} size={13} />,
                }))}
              />
            </SettingsRow>
            <SettingsRow
              title="Notify me"
              description="When a run finishes, fails, or is waiting for you."
            >
              <Switch
                checked={d.notify}
                onCheckedChange={notify => set({notify})}
              />
            </SettingsRow>
          </SettingsCard>
        </SettingsGroup>

        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>MCP servers</SettingsGroupTitle>
            <span className="flex-1" />
            <SettingsGroupHint>
              Your connected servers, same as in a thread
            </SettingsGroupHint>
          </SettingsGroupHead>
          {/* The rows of the MCP servers tab: logo, name and detail, a switch. */}
          <SettingsCard>
            <SettingsRow
              title="Every enabled server"
              description="Off to pick which servers its runs get."
            >
              <Switch
                checked={d.mcpServers === null}
                onCheckedChange={all =>
                  set({
                    mcpServers: all ? null : servers.map(s => s.name),
                  })
                }
              />
            </SettingsRow>
            {d.mcpServers !== null &&
              servers.map(s => {
                const on = d.mcpServers?.includes(s.name) ?? false;

                return (
                  <ItemRow key={s.name}>
                    <ItemMain>
                      <ItemIcon>
                        <McpLogo server={s.name} size={18} />
                      </ItemIcon>
                      <ItemText>
                        <ItemName>{s.name}</ItemName>
                        <ItemDetail
                          className={cn(s.state === 'error' && 'text-danger')}
                        >
                          {s.state === 'connected'
                            ? `${s.tools.length} tool${s.tools.length === 1 ? '' : 's'}`
                            : s.state === 'error'
                              ? (s.error ?? "Couldn't connect")
                              : s.state === 'needs-auth'
                                ? 'Needs sign-in'
                                : s.state === 'starting'
                                  ? 'Connecting…'
                                  : s.state === 'authorizing'
                                    ? 'Signing in…'
                                    : 'Connects when a run starts'}
                        </ItemDetail>
                      </ItemText>
                      <Switch
                        aria-label={`Use ${s.name}`}
                        checked={on}
                        onCheckedChange={v =>
                          set({
                            mcpServers: v
                              ? [...(d.mcpServers ?? []), s.name]
                              : (d.mcpServers ?? []).filter(n => n !== s.name),
                          })
                        }
                      />
                    </ItemMain>
                  </ItemRow>
                );
              })}
          </SettingsCard>
        </SettingsGroup>

        <PageActions>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={!canSave || saving} onClick={() => void save()}>
            {isNew ? 'Create automation' : 'Save'}
          </Button>
        </PageActions>
      </PageBody>
    </Page>
  );
}
