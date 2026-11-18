import type {FactoryWork} from '@n8n-loop/protocol/host-api/factory';
import {
  type FactoryBriefing,
  type FactoryStats,
  type LearnedFrom,
  type QuestionersView,
  type FactorySignal,
  type ResponsibilitiesView,
  type ResponsibilityAnswer,
  type ResponsibilityShown,
  rankAsk,
} from '@n8n-loop/protocol/host-api/factory-responsibility';
import {type ReactNode, useEffect, useState} from 'react';

import {TrashIcon} from '@/components/icons';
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
  const failures =
    s && s.failed > 0
      ? `Failed ${plural(s.failed, 'time')} of ${s.runs}${s.lastError ? `, last: ${s.lastError}` : ''}.`
      : '';

  if (!s?.asked)
    return failures
      ? `No questions asked yet. ${failures}`
      : 'No questions asked yet.';

  const bits = [
    `Asked ${plural(s.asked, 'question')}, ${s.changed} changed the work`,
    s.overruled > 0 &&
      `the agent moved on over ${s.overruled}, ${s.overruledWrong} of which went wrong`,
    s.overclaimed > 0 &&
      `${plural(s.overclaimed, 'answer')} claimed a change that wasn't made`,
    s.missed > 0 &&
      `let through ${plural(s.missed, 'piece')} later sent back or broken`,
  ].filter(Boolean);

  return `${bits.join(' · ')}.${failures ? ` ${failures}` : ''}`;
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
          Before Factory accepts a step, a questioner on your default model
          reads the work and asks what the agent may have missed. The agent
          answers, then decides when to move on.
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

const answer = (id: string, a: ResponsibilityAnswer) =>
  void host.answerResponsibility(id, a).catch(fail);

const FOUND: Record<LearnedFrom['kind'], string> = {
  regression: 'broke main after it merged',
  'sent-back': 'you sent it back',
  'audit-bad': 'an audit found it wrong',
};

const list = (xs: readonly string[]) =>
  xs.length <= 1
    ? (xs[0] ?? '')
    : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;

/** The mistakes it came from: why it exists at all. */
function LearnedFromRows({r}: {r: ResponsibilityShown}) {
  return (
    <>
      {r.learnedFrom.slice(0, 3).map(m => (
        <ItemRow key={m.workId}>
          <ItemMain>
            <StatusDot tone="bad" />
            <ItemText>
              <ItemName className="font-normal">
                <span className="font-medium">{m.title}</span> · {FOUND[m.kind]}
              </ItemName>
              <ItemDetail>
                {m.mistake.split('\n')[0]} · {ago(m.at)}
              </ItemDetail>
            </ItemText>
          </ItemMain>
        </ItemRow>
      ))}
      {r.learnedFrom.length > 3 && (
        <div className="px-4 py-2 type-caption text-muted-soft">
          and {plural(r.learnedFrom.length - 3, 'more mistake')} like these
        </div>
      )}
    </>
  );
}

/** What its checks are and whether they have been shown to catch the mistake. */
function checksText(r: ResponsibilityShown): string {
  const checks = list(r.probes.map(p => p.command));
  const rp = r.replay;

  if (!rp)
    return r.status === 'kept'
      ? `Runs ${checks}.`
      : `Would run ${checks}. Not tried on the mistake yet: a check that isn't one of the project's own scripts runs only once you keep it.`;

  if (rp.failedOnBad && rp.passedOnGood)
    return `Runs ${checks}. Tried on the mistake: it fails on the broken change (${rp.bad}) and passes on the one before (${rp.good}), so it would have caught it.`;

  return `Runs ${checks}. Tried on the mistake, it ${
    rp.failedOnBad
      ? 'also fails on the change before'
      : "doesn't fail on the broken change"
  }, so it isn't shown to catch it yet.`;
}

/** A responsibility Factory learned and hasn't been answered: the evidence, then keep or not. */
function ProposedCard({r}: {r: ResponsibilityShown}) {
  const shown = r.status === 'proposed';

  return (
    <SettingsGroup>
      <SettingsGroupHead>
        <SettingsGroupTitle>{r.name}</SettingsGroupTitle>
        <span className="flex-1" />
        <Badge variant="outline">
          {shown ? 'Would have caught it' : 'Still learning'}
        </Badge>
      </SettingsGroupHead>
      <SettingsCard>
        <SettingsRow title={r.goal} description={checksText(r)}>
          <Button
            variant="outline"
            size="sm"
            onClick={() => answer(r.id, 'decline')}
          >
            Not this
          </Button>
          <Button size="sm" onClick={() => answer(r.id, 'keep')}>
            Keep it
          </Button>
        </SettingsRow>
        <LearnedFromRows r={r} />
      </SettingsCard>
    </SettingsGroup>
  );
}

/** What it may do alone, as its record has earned it. */
function earnedText(r: ResponsibilityShown): {title: string; detail: string} {
  const l = r.limits;

  const record =
    l.merged === 0
      ? 'No merges of its own since it was kept, or since the last that went wrong.'
      : `${l.held} of its ${plural(l.merged, 'merge')} held since the last that went wrong, so it holds at least ${pct(l.holds)} of the time.`;

  const where = [
    l.proven.length > 0 && `Proven in ${list(l.proven)}.`,
    l.burned.length > 0 &&
      `Always asks in ${list(l.burned)}, where a change of its went wrong.`,
  ]
    .filter(Boolean)
    .join(' ');

  const pace = `${r.weekWork} of ${l.weekCap} pieces of work this week · ${r.open} open · a step may be refused ${l.maxTries} times`;

  return r.merge === 'auto-if'
    ? {
        title: `Merges alone: up to ${l.maxLines ?? 0} lines, in ${list(l.proven) || 'no folder yet'}`,
        detail: `${record} ${where} ${l.auditPercent}% of what it merges alone comes to you to audit. ${pace}.`,
      }
    : {
        title: r.proposal ? 'Could merge alone' : 'Asks before merging',
        detail: `${record} ${where} ${
          r.proposal ? '' : 'Merging alone is proposed once that reaches 80%. '
        }${pace}.`,
      };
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
                  ? ' · held: it has started as much this week as its record allows'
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
}: {
  r: ResponsibilityShown;
  signals: readonly FactorySignal[];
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
  const paused = r.status === 'paused';
  const earned = earnedText(r);

  return (
    <SettingsGroup>
      <SettingsGroupHead>
        <SettingsGroupTitle>{r.name}</SettingsGroupTitle>
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="xs"
          onClick={() => answer(r.id, paused ? 'keep' : 'pause')}
        >
          {paused ? 'Resume' : 'Pause'}
        </Button>
        <Button
          variant="ghost"
          size="xs"
          aria-label="Forget"
          title="Forget it. Factory may learn it again from a later mistake."
          onClick={() => {
            if (confirm(`Forget "${r.name}"? Work it started stays.`))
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
            paused
              ? `Paused: not checked. ${checksText(r)}`
              : r.ok === null
                ? `Not checked yet. ${checksText(r)}`
                : r.ok
                  ? `Holding, checked ${ago(r.lastCheckedAt ?? 0)}. ${checksText(r)}`
                  : `Failing: ${r.failing.join(', ')}, checked ${ago(r.lastCheckedAt ?? 0)}. ${checksText(r)}`
          }
          icon={
            <StatusDot
              tone={paused || r.ok === null ? 'idle' : r.ok ? 'good' : 'bad'}
            />
          }
        />
        <SettingsRow title={earned.title} description={earned.detail}>
          {r.merge === 'auto-if' && <Badge>Earned</Badge>}
        </SettingsRow>
        <div className="px-4 py-3">
          <TrackRecord stats={r.stats} />
          {r.ladder.slice(0, 3).map(e => (
            <p key={e.at} className="type-caption text-muted-soft">
              {ago(e.at)} · {LADDER[e.kind]}: {e.reason}
            </p>
          ))}
        </div>
        <LearnedFromRows r={r} />
        <SettingsRow
          title="Run the checks now"
          description="They run by themselves whenever main moves. On a clean copy of main; a failure starts work, once. Simulate breaks things on purpose to see whether the checks notice."
        >
          <Button
            variant="outline"
            size="sm"
            disabled={busy !== null || paused}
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

const LADDER: Record<ResponsibilityShown['ladder'][number]['kind'], string> = {
  proposed: 'Proposed merging alone',
  raised: 'You let it merge alone',
  declined: 'You said not yet',
  demoted: 'Back to asking',
};

/**
 * The page: what Factory has learned to keep true from its own mistakes. Nothing here is typed in. The user answers
 * what was learned (keep it or not) and sees what each one has earned; the host works the limits out from the record.
 */
export function ResponsibilitiesPage({
  projectId,
  scope,
  view,
}: {
  projectId: string;
  scope: ReactNode;
  view: ResponsibilitiesView | null;
}) {
  const mine = (view?.responsibilities ?? []).filter(
    r => r.projectId === projectId,
  );

  const order = {proposed: 0, learning: 1} as Record<string, number>;
  const asking = mine
    .filter(r => r.status === 'proposed' || r.status === 'learning')
    .sort((a, b) => (order[a.status] ?? 0) - (order[b.status] ?? 0));

  const kept = mine.filter(r => r.status === 'kept' || r.status === 'paused');
  const declined = mine.filter(r => r.status === 'declined');
  const sim = view?.simulation;

  return (
    <>
      <SettingsHeader
        title="Responsibilities"
        description="What Factory has learned to keep true, from its own mistakes. Each time a merge breaks main, is sent back or fails an audit, it works out the check that would have caught it and tries it on that mistake. You say whether to keep it; what it may do alone is earned from its record."
      >
        {scope}
      </SettingsHeader>

      {asking.map(r => (
        <ProposedCard key={r.id} r={r} />
      ))}

      {kept.map(r => (
        <ResponsibilityCard key={r.id} r={r} signals={view?.signals ?? []} />
      ))}

      {mine.length === declined.length && (
        <SettingsCard>
          <div className="p-4 type-caption text-muted-soft">
            Nothing learned yet. The first time something Factory merged breaks
            main, is sent back or fails an audit, the check that would have
            caught it shows up here for you to keep or not.
          </div>
        </SettingsCard>
      )}

      {declined.length > 0 && (
        <p className="type-caption text-muted-soft">
          Not kept: {list(declined.map(r => r.name))}. Factory won’t propose
          these again.{' '}
          {declined.map(r => (
            <button
              key={r.id}
              type="button"
              className="underline"
              onClick={() => answer(r.id, 'keep')}
            >
              Keep “{r.name}” after all
            </button>
          ))}
        </p>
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
          {sim.clean} clean rounds. Merging alone is not proposed while the
          checks miss what was broken.
        </p>
      )}
    </>
  );
}
