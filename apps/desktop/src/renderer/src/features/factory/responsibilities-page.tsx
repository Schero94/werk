import type {FactoryWork} from '@n8n-loop/protocol/host-api/factory';
import {
  DEFAULT_AUTHORITY,
  DEFAULT_BUDGET,
  type FactoryBriefing,
  type FactoryStats,
  type QuestionersView,
  type FactorySignal,
  type ResponsibilitiesView,
  type ResponsibilityInput,
  type ResponsibilityShown,
  rankAsk,
} from '@n8n-loop/protocol/host-api/factory-responsibility';
import {type ReactNode, useEffect, useState} from 'react';

import {PlusIcon, TrashIcon} from '@/components/icons';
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
  SettingsGroupHint,
  SettingsGroupTitle,
  SettingsHeader,
  SettingsRow,
} from '@/components/settings-group';
import {StatusDot} from '@/components/status-dot';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Switch} from '@/components/ui/switch';
import {Textarea} from '@/components/ui/textarea';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {notify} from '@/lib/notify';

/** Responsibilities, their signals and the simulator, kept current while the page is open. */
export function useResponsibilities(): ResponsibilitiesView | null {
  const [view, setView] = useState<ResponsibilitiesView | null>(null);

  useEffect(() => {
    let live = true;
    const read = () =>
      void host
        .listResponsibilities()
        .then(v => live && setView(v))
        .catch((err: unknown) => console.error(err));

    read();
    const off = host.onFactoryChanged(read);

    return () => {
      live = false;
      off();
    };
  }, []);

  return view;
}

/** What happened since a time; read again whenever Factory changes. */
/** The questioners' standing questions and drill scores, kept current while the page is open. */
function useQuestioners(): QuestionersView | null {
  const [view, setView] = useState<QuestionersView | null>(null);

  useEffect(() => {
    let live = true;
    const read = () =>
      void host
        .listQuestioners()
        .then(v => live && setView(v))
        .catch((err: unknown) => console.error(err));

    read();
    const off = host.onFactoryChanged(read);

    return () => {
      live = false;
      off();
    };
  }, []);

  return view;
}

export function useBriefing(
  projectIds: readonly string[],
  since: number,
): FactoryBriefing[] {
  const [briefs, setBriefs] = useState<FactoryBriefing[]>([]);
  const key = projectIds.join(',');

  useEffect(() => {
    let live = true;
    const read = () =>
      void Promise.all(projectIds.map(id => host.factoryBriefing(id, since)))
        .then(b => live && setBriefs(b))
        .catch((err: unknown) => console.error(err));

    read();
    const off = host.onFactoryChanged(read);

    return () => {
      live = false;
      off();
    };
    // `key` stands for the list of projects.
  }, [key, since]);

  return briefs;
}

const fail = (err: unknown) => notify(ipcErrorMessage(err), 'error');

const ago = (at: number) => {
  const m = Math.max(0, Math.round((Date.now() - at) / 60000));

  return m < 1
    ? 'just now'
    : m < 60
      ? `${m} min ago`
      : m < 1440
        ? `${Math.round(m / 60)} h ago`
        : `${Math.round(m / 1440)} d ago`;
};

const pct = (n: number | null) =>
  n === null ? 'none yet' : `${Math.round(n * 100)}%`;

/** What happened and what needs you, in a few lines instead of a queue to read. */
export function Briefing({
  briefs,
  names,
  onOpen,
}: {
  briefs: readonly FactoryBriefing[];
  names: (projectId: string) => string;
  onOpen: (workId: string) => void;
}) {
  const lines: {key: string; tone: 'ok' | 'warn' | 'bad'; text: ReactNode}[] =
    [];

  const items = (
    kind: 'shipped' | 'decided' | 'reverted' | 'unsure',
    tone: 'ok' | 'warn' | 'bad',
    verb: string,
  ) =>
    briefs.forEach((b, i) =>
      b[kind].forEach(x =>
        lines.push({
          key: `${kind}${i}${x.workId}`,
          tone,
          text: (
            <button
              type="button"
              className="text-left hover:underline"
              onClick={() => onOpen(x.workId)}
            >
              {verb} <span className="font-medium">{x.title}</span>
              {x.note ? ` · ${x.note}` : ''}
            </button>
          ),
        }),
      ),
    );

  items('reverted', 'bad', 'Reverted');
  items('unsure', 'warn', 'Unsure about');
  items('decided', 'ok', 'Merged on its own:');
  items('shipped', 'ok', 'Shipped');
  void names;

  if (lines.length === 0) return null;

  return (
    <SettingsGroup>
      <SettingsGroupHead>
        <SettingsGroupTitle>While you were away</SettingsGroupTitle>
      </SettingsGroupHead>
      <SettingsCard>
        {lines.slice(0, 8).map(l => (
          <ItemRow key={l.key}>
            <ItemMain>
              <StatusDot
                tone={
                  l.tone === 'ok' ? 'good' : l.tone === 'warn' ? 'warn' : 'bad'
                }
              />
              <ItemText>
                <ItemName className="font-normal">{l.text}</ItemName>
              </ItemText>
            </ItemMain>
          </ItemRow>
        ))}
      </SettingsCard>
    </SettingsGroup>
  );
}

/** Proposals to let a responsibility merge alone, answered right on the overview. */
export function Proposals({briefs}: {briefs: readonly FactoryBriefing[]}) {
  const all = briefs.flatMap(b => b.proposals);
  if (all.length === 0) return null;

  return (
    <SettingsGroup>
      <SettingsGroupHead>
        <SettingsGroupTitle>Worth deciding</SettingsGroupTitle>
      </SettingsGroupHead>
      <SettingsCard>
        {all.map(p => (
          <SettingsRow
            key={p.responsibilityId}
            title={`Let "${p.name}" merge small, proven changes on its own?`}
            description={p.reason}
          >
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                void host.answerProposal(p.responsibilityId, false).catch(fail)
              }
            >
              Not yet
            </Button>
            <Button
              size="sm"
              onClick={() =>
                void host.answerProposal(p.responsibilityId, true).catch(fail)
              }
            >
              Yes
            </Button>
          </SettingsRow>
        ))}
      </SettingsCard>
    </SettingsGroup>
  );
}

/** Merges the host made on its own, picked for the user to check. */
export function Audits({
  work,
  onOpen,
}: {
  work: readonly FactoryWork[];
  onOpen: (w: FactoryWork) => void;
}) {
  const pending = work.filter(w => w.audit === 'pending');
  if (pending.length === 0) return null;

  const verdict = (w: FactoryWork, good: boolean) => {
    const note = good ? undefined : (prompt('What was wrong?') ?? undefined);
    if (!good && note === undefined) return;
    void host.auditFactoryWork(w.id, good, note).catch(fail);
  };

  return (
    <SettingsGroup>
      <SettingsGroupHead>
        <SettingsGroupTitle>Check what it did alone</SettingsGroupTitle>
      </SettingsGroupHead>
      <SettingsCard>
        {pending.map(w => (
          <SettingsRow
            key={w.id}
            title={w.title}
            description="Merged without asking. Was it right?"
            onClick={() => onOpen(w)}
          >
            <Button
              variant="outline"
              size="sm"
              onClick={e => {
                e.stopPropagation();
                verdict(w, false);
              }}
            >
              Wrong
            </Button>
            <Button
              size="sm"
              onClick={e => {
                e.stopPropagation();
                verdict(w, true);
              }}
            >
              Fine
            </Button>
          </SettingsRow>
        ))}
      </SettingsCard>
    </SettingsGroup>
  );
}

/** Why a piece asks for you before another does. */
export function askOrder(work: readonly FactoryWork[]) {
  return [...work]
    .map(w => ({w, ...rankAsk(w)}))
    .sort((a, b) => b.score - a.score || b.w.updatedAt - a.w.updatedAt);
}

function TrackRecord({stats}: {stats: FactoryStats}) {
  if (stats.merged === 0)
    return (
      <p className="type-caption text-muted-soft">
        Nothing merged yet, so there is no record to trust.
      </p>
    );

  const bits = [
    `${stats.merged} merged`,
    `${stats.firstTime} first time`,
    `${stats.sentBack} sent back`,
    `${stats.regressions} broke something`,
    stats.autoMerged && `${stats.autoMerged} merged alone`,
    stats.audits.ok + stats.audits.bad > 0 &&
      `audits ${stats.audits.ok} fine, ${stats.audits.bad} wrong`,
    stats.selfVerified &&
      `${stats.selfVerified} checked by the model that built it`,
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-1 type-caption text-muted-soft">
      <p>{bits.join(' · ')}</p>
      {stats.calibration.map(c => (
        <p key={c.confidence}>
          Said {c.confidence} confidence on {c.merged}; {c.regressed} broke.
        </p>
      ))}
    </div>
  );
}

const QUESTIONED = ['spec', 'build', 'prove'] as const;
type Questioned = (typeof QUESTIONED)[number];

const STEP_NAME: Record<Questioned, string> = {
  spec: 'Spec',
  build: 'Build',
  prove: 'Prove',
};

/** What each step's questioner looks for, in a line. */
const LOOKS_FOR: Record<Questioned, string> = {
  spec: 'Asks what the goal and its checks leave out.',
  build:
    'Asks what the change leaves open: callers it missed, behaviour no check names.',
  prove:
    'Asks whether the proof shows each check the way a user would meet it.',
};

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** How a step's questioner has done on real work, in words. */
function track(s: FactoryStats['questioners'][number] | undefined): string {
  if (!s?.asked) return 'No questions asked yet.';

  const bits = [
    `Asked ${plural(s.asked, 'question')}, ${s.changed} changed the work`,
    s.overruled > 0 &&
      `the agent moved on over ${s.overruled}, ${s.overruledWrong} of which went wrong`,
    s.overclaimed > 0 &&
      `${plural(s.overclaimed, 'answer')} claimed a change that wasn't made`,
    s.missed > 0 &&
      `let through ${plural(s.missed, 'piece')} later sent back or broken`,
  ].filter(Boolean);

  return `${bits.join(' · ')}.`;
}

/** The last test on past mistakes, or why there is nothing to test on yet. */
function tested(
  d: QuestionersView['drills'][number] | undefined,
  replayable: number,
): string {
  if (d)
    return d.cases === 0
      ? `Last test ${ago(d.at)}: no questioner model could be reached.`
      : `Last test ${ago(d.at)}: would have caught ${d.caught} of ${plural(d.cases, 'past mistake')}.`;

  return replayable === 0
    ? 'Can be tested once work in this project is sent back or breaks.'
    : `${plural(replayable, 'past mistake')} to test it on.`;
}

/**
 * The questioners: what each step's asks, how it has done on real work and on past mistakes, and the questions it
 * learned. Nothing here is typed by hand; a learned question stays because answering it changed the work.
 */
function Questioners({
  projectId,
  stats,
}: {
  projectId: string;
  stats: FactoryStats | undefined;
}) {
  const view = useQuestioners();
  const [busy, setBusy] = useState<Questioned | null>(null);

  const learned = (view?.standing ?? []).filter(
    q => q.projectId === projectId && !q.dropped,
  );

  const test = (step: Questioned) => {
    setBusy(step);
    host
      .drillQuestioner(projectId, step)
      .catch(fail)
      .finally(() => setBusy(null));
  };

  return (
    <>
      <SettingsGroup>
        <SettingsGroupHead>
          <SettingsGroupTitle>Questioners</SettingsGroupTitle>
        </SettingsGroupHead>
        <SettingsGroupHint>
          Before Factory accepts a step, a model from another family reads the
          work and asks what the agent may have missed. The agent answers before
          it moves on.
        </SettingsGroupHint>
        <SettingsCard>
          {QUESTIONED.map(step => {
            const replayable =
              view?.replayable.find(
                x => x.projectId === projectId && x.step === step,
              )?.count ?? 0;

            const d = view?.drills.find(
              x => x.projectId === projectId && x.step === step,
            );

            return (
              <SettingsRow
                key={step}
                title={STEP_NAME[step]}
                description={
                  <>
                    <span className="block">{LOOKS_FOR[step]}</span>
                    <span className="block text-muted-soft">
                      {track(stats?.questioners.find(x => x.step === step))}{' '}
                      {tested(d, replayable)}
                    </span>
                  </>
                }
              >
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy !== null || replayable === 0}
                  title="Replay this questioner on the project's last few pieces of work that were sent back or broke, and count how many of those problems its questions would have found."
                  onClick={() => test(step)}
                >
                  {busy === step ? 'Testing…' : 'Test on past mistakes'}
                </Button>
              </SettingsRow>
            );
          })}
        </SettingsCard>
      </SettingsGroup>

      <SettingsGroup>
        <SettingsGroupHead>
          <SettingsGroupTitle>Learned questions</SettingsGroupTitle>
        </SettingsGroupHead>
        <SettingsGroupHint>
          When work is sent back, breaks something or fails an audit, Factory
          adds a question to the step that let it through. A question that stops
          changing the work is dropped.
        </SettingsGroupHint>
        <SettingsCard>
          {learned.map(q => (
            <ItemRow key={q.id}>
              <ItemMain>
                <ItemText>
                  <ItemName className="font-normal">{q.text}</ItemName>
                  <ItemDetail>
                    {STEP_NAME[q.step]} · asked {q.asked}, changed the work{' '}
                    {q.changed}
                    {q.vindicated
                      ? ` · right ${q.vindicated}× when the agent moved on`
                      : ''}
                    {q.trial ? ' · on trial' : ''} · learned from {q.from}
                  </ItemDetail>
                </ItemText>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label="Stop asking"
                  title="Stop asking"
                  onClick={() =>
                    void host.removeStandingQuestion(q.id).catch(fail)
                  }
                >
                  <TrashIcon size={13} />
                </Button>
              </ItemMain>
            </ItemRow>
          ))}
          {learned.length === 0 && (
            <div className="py-4 type-small text-muted-ink">None yet.</div>
          )}
        </SettingsCard>
      </SettingsGroup>
    </>
  );
}

const lines = (text: string) =>
  text
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);

/** The form for a responsibility: goal, probes, budget and what it may do alone. The ladder's rung isn't here. */
function ResponsibilityForm({
  projectId,
  initial,
  onDone,
}: {
  projectId: string;
  initial: ResponsibilityShown | null;
  onDone: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [goal, setGoal] = useState(initial?.goal ?? '');
  const [setup, setSetup] = useState(initial?.setup ?? '');
  const [probes, setProbes] = useState(
    (initial?.probes ?? []).map(p => `${p.name}: ${p.command}`).join('\n'),
  );

  const [every, setEvery] = useState(String(initial?.everyMinutes ?? 60));
  const a = initial?.authority ?? DEFAULT_AUTHORITY;
  const b = initial?.budget ?? DEFAULT_BUDGET;
  const [maxLines, setMaxLines] = useState(String(a.maxLines));
  const [deny, setDeny] = useState(a.deny.join('\n'));
  const [allow, setAllow] = useState(a.allow.join('\n'));
  const [raiseAfter, setRaiseAfter] = useState(String(a.raiseAfter));
  const [audit, setAudit] = useState(String(a.auditPercent));
  const [tries, setTries] = useState(String(b.maxTries));
  const [week, setWeek] = useState(String(b.maxWorkPerWeek));

  const submit = () => {
    const parsed = lines(probes).map(l => {
      const at = l.indexOf(':');

      return at > 0
        ? {name: l.slice(0, at).trim(), command: l.slice(at + 1).trim()}
        : {name: l.split(/\s+/)[0] ?? l, command: l};
    });

    const input: ResponsibilityInput = {
      projectId,
      name,
      goal,
      ...(setup.trim() && {setup}),
      probes: parsed,
      everyMinutes: Number(every) || 60,
      authority: {
        ...a,
        maxLines: Number(maxLines) || a.maxLines,
        deny: lines(deny),
        allow: lines(allow),
        raiseAfter: Number(raiseAfter) || a.raiseAfter,
        auditPercent: Math.min(100, Math.max(0, Number(audit) || 0)),
      },
      budget: {
        maxTries: Number(tries) || b.maxTries,
        maxWorkPerWeek: Number(week) || b.maxWorkPerWeek,
      },
      enabled: initial?.enabled ?? true,
    };

    void host
      .saveResponsibility(initial?.id ?? null, input)
      .then(onDone)
      .catch(fail);
  };

  const field = (label: string, node: ReactNode, hint?: string) => (
    <label className="flex flex-col gap-1">
      <span className="type-caption font-medium">{label}</span>
      {node}
      {hint && <span className="type-caption text-muted-soft">{hint}</span>}
    </label>
  );

  return (
    <SettingsCard>
      <div className="flex flex-col gap-3 p-4">
        {field(
          'Name',
          <Input value={name} onChange={e => setName(e.target.value)} />,
        )}
        {field(
          'What should stay true',
          <Textarea
            rows={2}
            value={goal}
            onChange={e => setGoal(e.target.value)}
            placeholder="Main stays green: it builds and its tests pass."
          />,
        )}
        {field(
          'Checks',
          <Textarea
            rows={3}
            value={probes}
            onChange={e => setProbes(e.target.value)}
            placeholder={'typecheck: pnpm typecheck\ntests: pnpm test'}
          />,
          'One per line as "name: command". Each runs on a clean copy of main and passes when it exits 0.',
        )}
        {field(
          'Setup before the checks',
          <Input
            value={setup}
            onChange={e => setSetup(e.target.value)}
            placeholder="pnpm install --offline"
          />,
        )}
        <div className="grid grid-cols-2 gap-3">
          {field(
            'Check every (minutes)',
            <Input value={every} onChange={e => setEvery(e.target.value)} />,
          )}
          {field(
            'Start at most (work per week)',
            <Input value={week} onChange={e => setWeek(e.target.value)} />,
          )}
          {field(
            'Stop after refused steps',
            <Input value={tries} onChange={e => setTries(e.target.value)} />,
          )}
          {field(
            'Merge alone up to (lines)',
            <Input
              value={maxLines}
              onChange={e => setMaxLines(e.target.value)}
            />,
          )}
          {field(
            'Propose merging alone after (clean merges)',
            <Input
              value={raiseAfter}
              onChange={e => setRaiseAfter(e.target.value)}
            />,
          )}
          {field(
            'Audit (% of merges done alone)',
            <Input value={audit} onChange={e => setAudit(e.target.value)} />,
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {field(
            'Never merge alone if it touches',
            <Textarea
              rows={3}
              value={deny}
              onChange={e => setDeny(e.target.value)}
            />,
            'Path prefixes, one per line.',
          )}
          {field(
            'Only merge alone inside',
            <Textarea
              rows={3}
              value={allow}
              onChange={e => setAllow(e.target.value)}
            />,
            'Empty for anywhere.',
          )}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onDone}>
            Cancel
          </Button>
          <Button size="sm" onClick={submit}>
            {initial ? 'Save' : 'Create'}
          </Button>
        </div>
      </div>
    </SettingsCard>
  );
}

function SignalRow({s}: {s: FactorySignal}) {
  const failed = s.kind === 'check-failed';

  return (
    <ItemRow>
      <ItemMain>
        <StatusDot tone={failed ? 'bad' : 'good'} />
        <ItemText>
          <ItemName className="font-normal">{s.summary}</ItemName>
          <ItemDetail>
            {ago(s.at)}
            {s.source === 'simulated' ? ' · simulated' : ''}
            {s.action === 'started-work'
              ? ' · started work'
              : s.action === 'already-open'
                ? ' · work already open'
                : s.action === 'held-budget'
                  ? ' · held: weekly budget used'
                  : ''}
          </ItemDetail>
        </ItemText>
      </ItemMain>
    </ItemRow>
  );
}

function ResponsibilityCard({
  r,
  signals,
  onEdit,
}: {
  r: ResponsibilityShown;
  signals: readonly FactorySignal[];
  onEdit: () => void;
}) {
  const [busy, setBusy] = useState<'check' | 'sim' | null>(null);

  const run = (kind: 'check' | 'sim') => {
    setBusy(kind);
    const done = () => setBusy(null);

    (kind === 'check'
      ? host.checkResponsibility(r.id)
      : host.simulateResponsibility(r.id, {injected: 4, clean: 2})
    )
      .then(done)
      .catch(err => {
        done();
        fail(err);
      });
  };

  const own = signals.filter(s => s.responsibilityId === r.id).slice(0, 4);

  return (
    <SettingsGroup>
      <SettingsGroupHead>
        <SettingsGroupTitle>{r.name}</SettingsGroupTitle>
        <span className="flex-1" />
        <Button variant="ghost" size="xs" onClick={onEdit}>
          Edit
        </Button>
        <Button
          variant="ghost"
          size="xs"
          aria-label="Delete"
          onClick={() => {
            if (confirm(`Delete "${r.name}"? Work it started stays.`))
              void host.deleteResponsibility(r.id).catch(fail);
          }}
        >
          <TrashIcon size={12} />
        </Button>
      </SettingsGroupHead>
      <SettingsCard>
        <SettingsRow
          title={r.goal}
          description={
            r.ok === null
              ? 'Not checked yet.'
              : r.ok
                ? `Holding. Checked ${ago(r.lastCheckedAt ?? 0)}.`
                : `Failing: ${r.failing.join(', ')}. Checked ${ago(r.lastCheckedAt ?? 0)}.`
          }
          icon={
            <StatusDot tone={r.ok === null ? 'idle' : r.ok ? 'good' : 'bad'} />
          }
        >
          <Switch
            checked={r.enabled}
            aria-label="Keep this true"
            onCheckedChange={enabled =>
              void host
                .saveResponsibility(r.id, {
                  ...r,
                  enabled,
                })
                .catch(fail)
            }
          />
        </SettingsRow>
        <SettingsRow
          title={
            r.authority.merge === 'ask'
              ? 'Asks before merging'
              : `Merges alone up to ${r.authority.maxLines} lines`
          }
          description={`${r.clean} clean in a row of ${r.authority.raiseAfter} · ${r.open} open · ${r.weekWork}/${r.budget.maxWorkPerWeek} this week`}
        >
          {r.authority.merge === 'auto-if' && <Badge>Earned</Badge>}
        </SettingsRow>
        <div className="px-4 py-3">
          <TrackRecord stats={r.stats} />
          {r.ladder.slice(0, 3).map(e => (
            <p key={e.at} className="type-caption text-muted-soft">
              {ago(e.at)} · {e.kind}: {e.reason}
            </p>
          ))}
        </div>
        <SettingsRow
          title="Run the checks now"
          description="On a clean copy of main. A failure starts work, once."
        >
          <Button
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => run('check')}
          >
            {busy === 'check' ? 'Checking…' : 'Check'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => run('sim')}
          >
            {busy === 'sim' ? 'Simulating…' : 'Simulate'}
          </Button>
        </SettingsRow>
        {own.map(s => (
          <SignalRow key={s.id} s={s} />
        ))}
      </SettingsCard>
    </SettingsGroup>
  );
}

/** The page: what Factory keeps true, how far it trusts itself, and a way to test the checks before relying on them. */
export function ResponsibilitiesPage({
  projectId,
  scope,
  view,
}: {
  projectId: string;
  scope: ReactNode;
  view: ResponsibilitiesView | null;
}) {
  const [editing, setEditing] = useState<ResponsibilityShown | 'new' | null>(
    null,
  );

  const mine = (view?.responsibilities ?? []).filter(
    r => r.projectId === projectId,
  );

  const sim = view?.simulation;

  return (
    <>
      <SettingsHeader
        title="Responsibilities"
        description="What Factory keeps true on its own. It checks, starts work when a check fails, reverts first when a merge caused it, and earns the right to merge alone."
      >
        {scope}
        <Button size="sm" onClick={() => setEditing('new')}>
          <PlusIcon size={13} /> New
        </Button>
      </SettingsHeader>

      {editing && (
        <ResponsibilityForm
          key={editing === 'new' ? 'new' : editing.id}
          projectId={projectId}
          initial={editing === 'new' ? null : editing}
          onDone={() => setEditing(null)}
        />
      )}

      {mine.map(r => (
        <ResponsibilityCard
          key={r.id}
          r={r}
          signals={view?.signals ?? []}
          onEdit={() => setEditing(r)}
        />
      ))}

      {mine.length === 0 && !editing && (
        <SettingsCard>
          <div className="p-4 type-caption text-muted-soft">
            Nothing is kept true yet. Create one, for example “main stays green”
            with your typecheck and test commands as checks.
          </div>
        </SettingsCard>
      )}

      {view && (
        <Questioners
          projectId={projectId}
          stats={view.projectStats[projectId]}
        />
      )}

      {sim && sim.rounds.length > 0 && (
        <p className="type-caption text-muted-soft">
          Simulator: broke {sim.injected} things, the checks caught {sim.caught}{' '}
          (recall {pct(sim.recall)}); {sim.falseAlarms} false alarms in{' '}
          {sim.clean} clean rounds. A raise is not proposed while recall is low.
        </p>
      )}
    </>
  );
}
