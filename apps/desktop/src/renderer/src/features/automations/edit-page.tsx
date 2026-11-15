import type {
  ApprovalPolicy,
  Attachment,
  ModelSummary,
  NetworkAccess,
} from '@n8n-loop/protocol';
import {
  type Automation,
  type AutomationInput,
  type AutomationSchedule,
  nextRunAt,
} from '@n8n-loop/protocol/host-api/automations';
import type {Project} from '@n8n-loop/protocol/host-api/types';
import {useState} from 'react';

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
import {
  segmentsToText,
  textToSegments,
  toAttachmentInputs,
  useAttachments,
} from '@/features/composer';
import {ServerRow, serverRowActions, useMcpView} from '@/features/mcp';
import {ProjectGlyph} from '@/features/projects';
import {useSkills} from '@/features/skills';

import {IDEAS, upcoming} from './parts';
import {PromptBox} from './prompt-box';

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
interface Draft extends Omit<
  AutomationInput,
  'schedule' | 'attachments' | 'effort' | 'network'
> {
  effort: string | null;
  network: NetworkAccess | null;
  /** The files it already has; new ones wait in `useAttachments` until saved. */
  kept: Attachment[];
  freq: Freq;
  time: string;
  day: number;
  minute: number;
}

/** What the page starts from: a new automation's fields, or a saved one with its files. */
type Initial = Omit<AutomationInput, 'attachments'> & {
  attachments?: Attachment[];
};

function toDraft({attachments, ...a}: Initial): Draft {
  const s = a.schedule;

  return {
    ...a,
    effort: a.effort ?? null,
    network: a.network ?? null,
    kept: attachments ?? [],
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
    effort,
    policy,
    network,
    mcpServers,
    enabled,
    notify,
  } = d;

  return {
    name,
    prompt,
    projectId,
    modelId,
    effort,
    policy,
    network,
    mcpServers,
    enabled,
    notify,
    schedule: scheduleOf(d),
  };
}

/** A new automation: blank, or filled from an idea, in the project the user is in, starting from the app's approval policy like a new thread does. */
export function newAutomation(
  projectId: string,
  idea: number | undefined,
  policy: ApprovalPolicy,
): Initial {
  const from = idea === undefined ? undefined : IDEAS[idea];

  return {
    name: from?.name ?? '',
    prompt: from?.prompt ?? '',
    projectId,
    modelId: null,
    effort: null,
    policy,
    network: null,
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
  appNetwork,
  onSave,
  onCancel,
}: {
  initial: Initial;
  /** The automation being edited; undefined for a new one. */
  existing: Automation | undefined;
  projects: readonly Project[];
  models: readonly ModelSummary[];
  defaultModelId: string | null;
  /** The app's network setting, which runs follow unless the automation picks its own. */
  appNetwork: NetworkAccess;
  onSave: (input: AutomationInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [d, setD] = useState(() => toDraft(initial));
  const [saving, setSaving] = useState(false);
  const [now] = useState(Date.now);
  const set = (patch: Partial<Draft>) => setD(prev => ({...prev, ...patch}));
  const {view: mcp, run} = useMcpView();
  const servers = (mcp?.servers ?? []).filter(s => s.state !== 'disabled');
  const files = useAttachments('automation');
  const {view: skillsView} = useSkills(d.projectId || null);
  // Read once: the box owns its text while typing, with URLs shown as chips.
  const [initialSegments] = useState(() => textToSegments(initial.prompt));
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
      const input: AutomationInput = {
        ...toInput(d),
        attachments: [
          ...d.kept.map(a => ({id: a.id})),
          ...(await toAttachmentInputs(files.items)),
        ],
      };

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

      files.clear();
    } finally {
      setSaving(false);
    }
  };

  return (
    // The page fills the scroll area and the actions stick to its bottom, so Save is in reach however long the form is.
    <Page wide className="flex min-h-full flex-col pb-0">
      <PageBody className="flex-1">
        <SettingsHeader
          onBack={onCancel}
          title={isNew ? 'New automation' : `Edit ${existing.name}`}
          description="Write it like a message to an agent. It runs on its own, on the schedule you pick."
        />

        <Input
          value={d.name}
          onChange={e => set({name: e.target.value})}
          placeholder="Name, e.g. Morning brief"
          className="h-10 type-body font-medium"
          autoFocus={isNew && !d.name}
        />

        {/* The new thread box, so writing an automation feels like starting a thread. */}
        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>What should the agent do?</SettingsGroupTitle>
          </SettingsGroupHead>
          <PromptBox
            initial={initialSegments}
            onChange={segments => set({prompt: segmentsToText(segments)})}
            kept={d.kept}
            onRemoveKept={id => set({kept: d.kept.filter(a => a.id !== id)})}
            pending={files.items}
            onAddFiles={files.add}
            onRemovePending={files.remove}
            skills={skillsView?.skills}
            models={models}
            defaultModelId={defaultModelId}
            appNetwork={appNetwork}
            settings={d}
            onSettings={set}
          />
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
            <SettingsGroupTitle className="flex-1">
              MCP servers
            </SettingsGroupTitle>
            {/* While picking: clear every switch at once, or turn them all back on once none are. */}
            {d.mcpServers !== null && servers.length > 0 && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() =>
                  set({
                    mcpServers: d.mcpServers?.length
                      ? []
                      : servers.map(s => s.name),
                  })
                }
              >
                {d.mcpServers.length ? 'Deselect all' : 'Select all'}
              </Button>
            )}
          </SettingsGroupHead>
          {/* The MCP servers tab's rows, with a switch for whether runs get each one. */}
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
                  // The MCP page's row, so signing in or pasting a token happens right here, without leaving this draft.
                  <ServerRow
                    key={s.name}
                    server={s}
                    actions={serverRowActions(s, run, () => {})}
                    canSaveSecrets={mcp?.canSaveSecrets}
                    idleHint="Connects when a run starts"
                    trailing={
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
                    }
                  />
                );
              })}
          </SettingsCard>
        </SettingsGroup>

        {/* The form scrolls under it, fading out just above it rather than at a hard edge. */}
        <PageActions
          data-sticky-footer
          className="sticky bottom-0 z-10 -mx-6 mt-auto bg-surface px-6 py-4 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-6 before:bg-linear-to-t before:from-surface"
        >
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
