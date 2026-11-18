import type {
  ApprovalPolicy,
  ModelSummary,
  NetworkAccess,
} from '@n8n-loop/protocol';
import {
  DEFAULT_WATCH_HOURS,
  FACTORY_STEPS,
  type FactoryStep,
  type FactoryStepSettings,
  type FactoryStepSkill,
  type FactoryFolder,
  type FactorySettings,
  type FactoryView,
  type FactoryWork,
} from '@n8n-loop/protocol/host-api/factory';
import type {FactoryBriefing} from '@n8n-loop/protocol/host-api/factory-responsibility';
import type {Project} from '@n8n-loop/protocol/host-api/types';
import {
  CheckIcon,
  CircleDashedIcon,
  GitBranchIcon,
  MessageSquareIcon,
  PaperclipIcon,
  SparklesIcon,
} from 'lucide-react';
import {type ReactNode, useRef, useState} from 'react';

import {ApprovalsPicker, NetworkPicker} from '@/components/access-pickers';
import {ChipSelect} from '@/components/chip-select';
import {CopyButton} from '@/components/copy-button';
import {EmptyState, EmptyStateButton} from '@/components/empty-state';
import {
  ChevronRightIcon,
  MoreIcon,
  PlusIcon,
  TrashIcon,
} from '@/components/icons';
import {
  ItemDetail,
  ItemIcon,
  ItemMain,
  ItemName,
  ItemRow,
  ItemText,
} from '@/components/item-row';
import {Markdown} from '@/components/markdown';
import {ModelEffortPicker} from '@/components/model-effort-picker';
import {Page, PageBody} from '@/components/page';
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {Switch} from '@/components/ui/switch';
import {Textarea} from '@/components/ui/textarea';
import {
  ComposerInput,
  PendingChip,
  type Segment,
  segmentsToText,
} from '@/features/composer';
import {
  toAttachmentInputs,
  useAttachments,
  useFileDrop,
} from '@/features/composer/use-attachments';
import {useMcpView} from '@/features/mcp';
import {ProjectGlyph} from '@/features/projects';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {notify} from '@/lib/notify';
import {cn} from '@/lib/utils';

import {FactoryReview} from './factory-review';
import {
  FACTORY_LISTS,
  type FactoryList,
  type FactoryLocation,
  listOf,
  WORK_STATE,
} from './factory-view';
import {
  askOrder,
  Audits,
  Briefing,
  Proposals,
  ResponsibilitiesPage,
  useBriefing,
  useResponsibilities,
} from './responsibilities-page';
import {breakerNotice, StepBreaker, WorkBreaker} from './work-breaker';
import {
  questionerNotice,
  StepQuestioner,
  WorkQuestioners,
  WorkQuestions,
} from './work-questions';

/** Factory's pages for one project; they talk to the host themselves. */
export function FactoryPages({
  at,
  onGo,
  view,
  folder,
  projects,
  models,
  defaultModelId,
  appPolicy,
  appNetwork,
  onOpenThread,
}: {
  at: FactoryLocation;
  onGo: (next: FactoryLocation) => void;
  view: FactoryView | null;
  folder: FactoryFolder | null;
  projects: readonly Project[];
  models: readonly ModelSummary[];
  defaultModelId: string | null;
  /** The app's approvals and network, which a step follows unless it sets its own. */
  appPolicy: ApprovalPolicy;
  appNetwork: NetworkAccess;
  onOpenThread: (threadId: string) => void;
}) {
  const projectId = at.projectId;
  const project = projects.find(p => p.id === projectId);
  const settings: FactorySettings = view?.settings.find(
    s => s.projectId === projectId,
  ) ?? {
    projectId: projectId ?? '',
    enabled: false,
    merge: 'ask',
    modelId: null,
    watchHours: DEFAULT_WATCH_HOURS,
    steps: [],
  };

  const responsibilities = useResponsibilities();
  const [since] = useState(() => Date.now() - 24 * 3600_000);
  const enabled = (view?.settings ?? [])
    .filter(s => s.enabled)
    .map(s => s.projectId);

  const briefs = useBriefing(enabled, since);

  const work = (view?.work ?? []).filter(w => w.projectId === projectId);
  const go = (page: FactoryLocation['at']) => onGo({projectId, at: page});

  const save = (patch: Partial<FactorySettings>) => {
    if (!projectId) return;
    const {enabled, merge, modelId, effort, watchHours, steps} = {
      ...settings,
      ...patch,
    };

    void host
      .saveFactory(projectId, {
        enabled,
        merge,
        modelId,
        effort,
        watchHours,
        steps,
      })
      .then(() => {
        if (patch.enabled === true) {
          notify(`Factory is on for ${project?.name ?? 'this project'}`);
          go({page: 'new'});
        }
      })
      .catch((err: unknown) => notify(ipcErrorMessage(err), 'error'));
  };

  if (!view) return null;

  const enabledIds = new Set(
    view.settings.filter(s => s.enabled).map(s => s.projectId),
  );

  if (at.at.page === 'overview')
    return (
      <OverviewPage
        work={view.work.filter(w => enabledIds.has(w.projectId))}
        projects={projects}
        enabledIds={enabledIds}
        onOpen={w =>
          onGo({projectId: w.projectId, at: {page: 'work', id: w.id}})
        }
        onOpenThread={onOpenThread}
        onNew={() => go({page: 'new'})}
        onSetUp={id => onGo({projectId: id, at: {page: 'settings'}})}
        onAnswer={(w, approve) =>
          void host
            .answerFactoryWork(w.id, {approve})
            .catch((err: unknown) => notify(ipcErrorMessage(err), 'error'))
        }
        onAll={list => go({page: list})}
        briefs={briefs}
      />
    );

  // Pages about one project say which, and let you change it, in their own header.
  const scope = (
    <ChipSelect
      align="end"
      variant="filled"
      small={false}
      label={project?.name ?? 'Pick a project'}
      icon={project && <ProjectGlyph icon={project.icon} size={15} />}
      value={projectId ?? ''}
      onValueChange={id => onGo({projectId: id, at: at.at})}
      options={projects.map(p => ({
        value: p.id,
        label: p.name,
        icon: <ProjectGlyph icon={p.icon} size={13} />,
      }))}
    />
  );

  if (!project)
    return (
      <FactoryPage>
        <SettingsHeader title="Factory" description="Pick a project to set up.">
          {scope}
        </SettingsHeader>
      </FactoryPage>
    );

  if (!settings.enabled || at.at.page === 'settings')
    return (
      <SettingsPageView
        project={project}
        settings={settings}
        models={models}
        defaultModelId={defaultModelId}
        onSave={save}
        scope={scope}
      />
    );

  switch (at.at.page) {
    case 'inbox':
    case 'running':
    case 'watching':
    case 'done':
      return (
        <ListPage
          list={at.at.page}
          onBack={() => go({page: 'overview'})}
          work={work.filter(w => listOf(w) === at.at.page)}
          onOpen={id => go({page: 'work', id})}
          onNew={() => go({page: 'new'})}
        />
      );
    case 'new':
      return (
        <NewWorkPage
          project={project}
          scope={scope}
          onStarted={w => go({page: 'work', id: w.id})}
        />
      );

    case 'work': {
      const id = at.at.id;
      const w = work.find(x => x.id === id);
      if (!w) return null;

      return (
        <WorkPage
          work={w}
          onFile={file => go({page: 'work', id: w.id, file})}
          onBack={() => go({page: listOf(w)})}
          onOpenThread={onOpenThread}
          onAnswer={(approve, note) =>
            void host
              .answerFactoryWork(w.id, {approve, ...(note && {note})})
              .catch((err: unknown) => notify(ipcErrorMessage(err), 'error'))
          }
          onForget={() => {
            if (
              !confirm(
                `Remove "${w.title}"? It stops, and its thread, worktree and branch are deleted. A pull request it opened stays.`,
              )
            )
              return;
            void host
              .removeFactoryWork(w.id)
              .then(() => go({page: listOf(w)}))
              .catch((err: unknown) => notify(ipcErrorMessage(err), 'error'));
          }}
        />
      );
    }

    case 'playbook': {
      const step = at.at.step ?? FACTORY_STEPS[0].key;
      const own = settings.steps.find(s => s.step === step) ?? {
        step,
        modelId: null,
        mcpServers: null,
      };

      return (
        <PlaybookPage
          scope={scope}
          step={step}
          onStep={s => go({page: 'playbook', step: s})}
          folder={folder}
          own={own}
          models={models}
          factoryModel={
            models.find(m => m.id === (settings.modelId ?? defaultModelId))
              ?.name ?? null
          }
          factoryModelId={settings.modelId ?? defaultModelId}
          factoryEffort={settings.effort ?? null}
          appPolicy={appPolicy}
          appNetwork={appNetwork}
          onSave={next =>
            save({
              steps: [
                ...settings.steps.filter(s => s.step !== step),
                ...(next.modelId !== null ||
                next.mcpServers !== null ||
                next.effort ||
                next.policy ||
                next.network
                  ? [next]
                  : []),
              ],
            })
          }
        />
      );
    }

    case 'responsibilities':
      return (
        <FactoryPage>
          <ResponsibilitiesPage
            projectId={project.id}
            scope={scope}
            view={responsibilities}
          />
        </FactoryPage>
      );

    case 'memory':
      return (
        <FilePage
          scope={scope}
          title="Memory"
          description="Factory's own memory for this project: .factory/memory.md, which you edit, then the lessons of every merged piece of work. Factory threads read this instead of n8n Loop's memory."
          text={folder?.memory ?? ''}
        />
      );
    case 'mistakes':
      return (
        <FilePage
          scope={scope}
          title="Mistakes"
          description="Every mistake Factory made or caught, including proof the host refused. Each piece keeps its own mistakes.md in its folder; these are the merged ones."
          text={folder?.mistakes ?? ''}
        />
      );
  }
}

function FactoryPage({children}: {children: ReactNode}) {
  return (
    <Page wide>
      <PageBody>{children}</PageBody>
    </Page>
  );
}

const LIST_COPY: Record<FactoryList, {description: string; empty: string}> = {
  inbox: {
    description:
      'Work waiting on you: a spec to approve, a merge, a question. Approve specs and merges right here.',
    empty: 'Nothing needs you',
  },
  running: {
    description: 'Work going through its steps, each in its own worktree.',
    empty: 'Nothing running',
  },
  watching: {
    description:
      'Merged work an automation checks every hour for regressions until its window ends. A regression comes back as new work.',
    empty: 'Nothing being watched',
  },
  done: {
    description: 'Merged or given up on. The proof stays in each branch.',
    empty: 'Nothing done yet',
  },
};

function ListPage({
  list,
  work,
  onBack,
  onOpen,
  onNew,
}: {
  list: FactoryList;
  onBack: () => void;
  work: FactoryWork[];
  onOpen: (id: string) => void;
  onNew: () => void;
}) {
  const label = FACTORY_LISTS.find(l => l.page === list)?.label ?? '';

  return (
    <FactoryPage>
      <SettingsHeader
        onBack={onBack}
        title={label}
        description={LIST_COPY[list].description}
      >
        <Button size="sm" onClick={onNew}>
          <PlusIcon size={13} /> New work
        </Button>
      </SettingsHeader>
      <SettingsGroup>
        <SettingsCard>
          {work.map(w => (
            <WorkRow key={w.id} work={w} onOpen={() => onOpen(w.id)} />
          ))}
          {work.length === 0 &&
            (list === 'running' ? (
              <EmptyStateButton
                icon={<PlusIcon size={15} />}
                title={LIST_COPY[list].empty}
                detail="Give Factory a goal and it takes it from spec to merge."
                onClick={onNew}
              />
            ) : (
              <EmptyState
                title={LIST_COPY[list].empty}
                detail="Work shows here as it moves."
              />
            ))}
        </SettingsCard>
      </SettingsGroup>
    </FactoryPage>
  );
}

/** Across every project: what needs you first, with the answer one click away, then what's running and watched. */
function OverviewPage({
  work,
  projects,
  enabledIds,
  onOpen,
  onOpenThread,
  onNew,
  onSetUp,
  onAnswer,
  onAll,
  briefs,
}: {
  briefs: readonly FactoryBriefing[];
  work: FactoryWork[];
  projects: readonly Project[];
  enabledIds: ReadonlySet<string>;
  onOpen: (w: FactoryWork) => void;
  onOpenThread: (threadId: string) => void;
  onNew: () => void;
  onSetUp: (projectId: string) => void;
  onAnswer: (w: FactoryWork, approve: boolean) => void;
  onAll: (list: FactoryList) => void;
}) {
  const name = (id: string) => projects.find(p => p.id === id)?.name ?? '';
  const recent = (list: FactoryList) =>
    work
      .filter(w => listOf(w) === list)
      .sort((a, b) => b.updatedAt - a.updatedAt);

  const needs = askOrder(recent('inbox')).map(x => x.w);
  const why = new Map(askOrder(needs).map(x => [x.w.id, x.reason]));
  const running = recent('running');
  const watching = recent('watching');
  const done = recent('done');
  const off = projects.filter(p => !enabledIds.has(p.id));

  const section = (
    title: string,
    rows: FactoryWork[],
    action?: (w: FactoryWork) => ReactNode,
    more?: ReactNode,
  ) =>
    rows.length > 0 && (
      <SettingsGroup>
        <SettingsGroupHead>
          <SettingsGroupTitle>{title}</SettingsGroupTitle>
          <span className="flex-1" />
          {more}
        </SettingsGroupHead>
        <SettingsCard>
          {rows.map(w => (
            <WorkRow
              key={w.id}
              work={w}
              project={enabledIds.size > 1 ? name(w.projectId) : undefined}
              action={action?.(w)}
              note={why.get(w.id)}
              onOpen={() => onOpen(w)}
            />
          ))}
        </SettingsCard>
      </SettingsGroup>
    );

  return (
    <FactoryPage>
      <SettingsHeader
        title="Overview"
        description={
          needs.length
            ? `${needs.length} waiting on you.`
            : running.length
              ? 'Nothing needs you. Factory is working.'
              : 'Nothing needs you.'
        }
      >
        <Button size="sm" onClick={onNew}>
          <PlusIcon size={13} /> New work
        </Button>
      </SettingsHeader>

      <Briefing
        briefs={briefs}
        names={name}
        onOpen={id => {
          const w = work.find(x => x.id === id);
          if (w) onOpen(w);
        }}
      />
      <Proposals briefs={briefs} />
      <Audits work={work} onOpen={onOpen} />
      {section('Needs you', needs, w => {
        const yes =
          w.askKind === 'spec'
            ? 'Approve spec'
            : w.askKind === 'merge'
              ? 'Merge'
              : w.askKind === 'stopped'
                ? 'Go on'
                : null;

        return yes ? (
          <Button
            size="sm"
            onClick={e => {
              e.stopPropagation();
              onAnswer(w, true);
            }}
          >
            {yes}
          </Button>
        ) : w.threadId ? (
          <Button
            size="sm"
            variant="outline"
            onClick={e => {
              e.stopPropagation();
              onOpenThread(w.threadId!);
            }}
          >
            Open thread
          </Button>
        ) : null;
      })}
      {section('Running', running)}
      {section('Watching', watching)}
      {section(
        'Done',
        done.slice(0, 5),
        undefined,
        done.length > 5 && (
          <Button variant="ghost" size="xs" onClick={() => onAll('done')}>
            All {done.length}
          </Button>
        ),
      )}

      {work.length === 0 && (
        <SettingsGroup>
          <SettingsCard>
            <EmptyStateButton
              icon={<PlusIcon size={15} />}
              title="Nothing yet"
              detail="Give Factory a goal and it takes it from spec to merge."
              onClick={onNew}
            />
          </SettingsCard>
        </SettingsGroup>
      )}

      {off.length > 0 && (
        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>Not on yet</SettingsGroupTitle>
          </SettingsGroupHead>
          <SettingsCard>
            {off.map(p => (
              <SettingsRow
                key={p.id}
                icon={<ProjectGlyph icon={p.icon} size={15} />}
                title={p.name}
              >
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onSetUp(p.id)}
                >
                  Set up
                </Button>
              </SettingsRow>
            ))}
          </SettingsCard>
        </SettingsGroup>
      )}
    </FactoryPage>
  );
}

function stepLabel(w: FactoryWork): string {
  return FACTORY_STEPS.find(s => s.key === w.step)?.label ?? w.step;
}

function WorkRow({
  work: w,
  project,
  action,
  note,
  onOpen,
}: {
  work: FactoryWork;
  note?: string;
  project?: string;
  action?: ReactNode;
  onOpen: () => void;
}) {
  const proven = w.checks.filter(c => c.proof).length;
  const questioner =
    breakerNotice(w.breakerRuns) ?? questionerNotice(w.questionerRuns);

  return (
    <ItemRow
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={e => {
        if (e.key === 'Enter') onOpen();
      }}
      className="group cursor-pointer"
    >
      <ItemMain>
        <StatusDot
          tone={WORK_STATE[w.state].tone}
          pulse={w.state === 'running'}
        />
        <ItemText>
          <ItemName>{w.title}</ItemName>
          <ItemDetail>
            {project ? `${project} · ` : ''}
            {note ? `${note} ` : ''}
            {w.ask ?? w.error ?? `${stepLabel(w)} · ${w.branch}`}
          </ItemDetail>
          {questioner && (
            <ItemDetail
              className={
                questioner.tone === 'bad'
                  ? 'text-red-700 dark:text-red-400'
                  : undefined
              }
            >
              {questioner.text}
            </ItemDetail>
          )}
        </ItemText>
        {action}
        {!action && w.state === 'needs-you' && (
          <Badge variant="warning">Needs you</Badge>
        )}
        {w.state === 'failed' && <Badge variant="destructive">Failed</Badge>}
        {w.checks.length > 0 && (
          <span className="shrink-0 type-caption text-muted-soft tabular-nums">
            {proven}/{w.checks.length} proven
          </span>
        )}
        <ChevronRightIcon
          size={12}
          className="shrink-0 text-muted-soft opacity-0 group-hover:opacity-100"
        />
      </ItemMain>
    </ItemRow>
  );
}

function NewWorkPage({
  project,
  scope,
  onStarted,
}: {
  project: Project;
  scope: ReactNode;
  onStarted: (w: FactoryWork) => void;
}) {
  const [segments, setSegments] = useState<Segment[]>([]);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const attachments = useAttachments(`factory:${project.id}`);
  const {dragging, handlers} = useFileDrop(files => attachments.add(files));
  const goal = segmentsToText(segments).trim();

  const start = () => {
    if (!goal || busy) return;
    setBusy(true);
    void toAttachmentInputs(attachments.items)
      .then(files =>
        host.startFactoryWork({
          projectId: project.id,
          goal,
          attachments: files,
        }),
      )
      .then(w => {
        attachments.clear();

        return onStarted(w);
      })
      .catch((err: unknown) => notify(ipcErrorMessage(err), 'error'))
      .finally(() => setBusy(false));
  };

  return (
    <div
      {...handlers}
      className="relative flex h-full min-h-full min-w-0 flex-1 flex-col"
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-50 flex animate-in items-center justify-center bg-surface-soft/50 duration-150 fade-in-0 supports-backdrop-filter:backdrop-blur-[1.5px]">
          <div className="flex animate-in items-center gap-2 rounded-full bg-surface py-2 pr-4 pl-3 type-small text-ink shadow-(--shadow-md) ring-1 ring-hairline duration-200 ease-out zoom-in-95 slide-in-from-bottom-1">
            <PaperclipIcon size={14} className="text-muted-ink" />
            Drop to attach
          </div>
        </div>
      )}
      <FactoryPage>
        <SettingsHeader
          title="New work"
          description={`Say what you want done in ${project.name}. Factory writes a spec for you to approve, then works it in its own worktree until it's proven, reviewed and ready to merge.`}
        >
          {scope}
        </SettingsHeader>
        <div className="relative flex flex-col gap-1 rounded-[16px] border border-hairline bg-surface pt-3 pr-3 pb-2 pl-4 shadow-(--shadow-md) transition-[border-color,box-shadow] duration-(--duration-fast) ease-(--ease-out) has-[[data-composer-input]:focus]:border-hairline-strong/30">
          {attachments.items.length > 0 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {attachments.items.map(a => (
                <PendingChip
                  key={a.key}
                  attachment={a}
                  onRemove={() => attachments.remove(a.key)}
                />
              ))}
            </div>
          )}
          <ComposerInput
            initial={[]}
            disabled={busy}
            minLines={4}
            label="What Factory should do"
            placeholder="Sending a message with only an image fails with an empty-text error…"
            onChange={setSegments}
            onSubmit={start}
            onPasteFiles={files => attachments.add(files)}
          />
          <div className="flex items-center justify-end gap-2">
            <div className="-ml-2 flex shrink-0 items-center">
              <Button
                variant="ghost"
                size="icon-sm"
                className="rounded-full text-muted-ink"
                onClick={() => picker.current?.click()}
                title="Attach files"
              >
                <PaperclipIcon />
              </Button>
              <input
                ref={picker}
                type="file"
                multiple
                hidden
                onChange={e => {
                  if (e.target.files) attachments.add(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>
            <span className="flex-1 type-caption text-muted-soft">
              Enter to start · Shift+Enter for a new line
            </span>
            <Button size="sm" disabled={!goal || busy} onClick={start}>
              {busy ? 'Starting…' : 'Start'}
            </Button>
          </div>
        </div>
      </FactoryPage>
    </div>
  );
}

function WorkPage({
  work: w,
  onFile,
  onBack,
  onOpenThread,
  onAnswer,
  onForget,
}: {
  work: FactoryWork;
  /** Opens one of the work's files in the viewer. */
  onFile: (path: string) => void;
  onBack: () => void;
  onOpenThread: (threadId: string) => void;
  onAnswer: (approve: boolean, note: string) => void;
  onForget: () => void;
}) {
  const at = FACTORY_STEPS.findIndex(s => s.key === w.step);
  const finished = w.state === 'done' || w.state === 'watching';
  const passed = new Set(w.history.map(h => h.step));

  return (
    <FactoryPage>
      <SettingsHeader
        onBack={onBack}
        title={w.title}
        description={
          <span className="flex items-center gap-1.5">
            <StatusDot
              tone={WORK_STATE[w.state].tone}
              pulse={w.state === 'running'}
            />
            {WORK_STATE[w.state].label} · {stepLabel(w)}
          </span>
        }
      >
        {w.threadId && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenThread(w.threadId!)}
          >
            <MessageSquareIcon size={13} />
            Open thread
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="ghost" size="icon" aria-label="More" />}
          >
            <MoreIcon size={15} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-40">
            <DropdownMenuItem variant="destructive" onClick={onForget}>
              <TrashIcon size={13} />
              Remove
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SettingsHeader>

      <FactoryReview work={w} />

      {w.ask && (
        <AskCard
          work={w}
          onAnswer={onAnswer}
          onFile={onFile}
          onOpenThread={onOpenThread}
        />
      )}

      {w.error && (
        <SettingsGroup>
          <SettingsCard>
            <SettingsRow title="It failed" description={w.error} />
          </SettingsCard>
        </SettingsGroup>
      )}

      <SettingsGroup>
        <SettingsGroupHead>
          <SettingsGroupTitle>Steps</SettingsGroupTitle>
        </SettingsGroupHead>
        <ol className="flex flex-wrap items-center gap-x-1 gap-y-2 type-small">
          {FACTORY_STEPS.map((s, i) => {
            const done = finished || passed.has(s.key) || i < at;
            const now = !finished && i === at;

            return (
              <li key={s.key} className="flex items-center gap-1">
                <span
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-(--radius-pill) px-2 py-0.5',
                    done && 'text-ink',
                    now && 'bg-surface-soft font-medium text-ink',
                    !done && !now && 'text-muted-soft',
                  )}
                >
                  {done ? (
                    <CheckIcon size={12} className="text-emerald-600" />
                  ) : now ? (
                    <StatusDot
                      tone={WORK_STATE[w.state].tone}
                      pulse={w.state === 'running'}
                    />
                  ) : (
                    <CircleDashedIcon size={12} />
                  )}
                  {s.label}
                  <StepQuestioner
                    step={s.key}
                    runs={w.questionerRuns}
                    questions={w.questions}
                  />
                  {s.key === 'prove' && <StepBreaker runs={w.breakerRuns} />}
                </span>
                {i < FACTORY_STEPS.length - 1 && (
                  <ChevronRightIcon size={10} className="text-muted-soft" />
                )}
              </li>
            );
          })}
        </ol>
      </SettingsGroup>

      <SettingsGroup>
        <SettingsGroupHead>
          <SettingsGroupTitle>Done when</SettingsGroupTitle>
        </SettingsGroupHead>
        <SettingsCard>
          {w.checks.map(c => (
            <ItemRow key={c.text}>
              <ItemMain>
                {c.proof ? (
                  <CheckIcon size={14} className="shrink-0 text-emerald-600" />
                ) : (
                  <CircleDashedIcon
                    size={14}
                    className="shrink-0 text-muted-soft"
                  />
                )}
                <ItemText>
                  <ItemName className="font-normal">{c.text}</ItemName>
                </ItemText>
                {c.proof ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    className="font-mono"
                    onClick={() => onFile(c.proof!)}
                  >
                    {c.proof}
                  </Button>
                ) : (
                  <span className="shrink-0 type-caption text-muted-soft">
                    Not proven yet
                  </span>
                )}
              </ItemMain>
            </ItemRow>
          ))}
          {w.checks.length === 0 && (
            <EmptyState
              title="No checks yet"
              detail="Spec writes them, and the host keeps them once it accepts the spec."
            />
          )}
        </SettingsCard>
      </SettingsGroup>

      {w.plan.length > 0 && (
        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>Skills planned</SettingsGroupTitle>
          </SettingsGroupHead>
          <SettingsCard>
            {w.plan.map(p => {
              const ran = w.history.findLast(h => h.step === p.step);
              const loaded = new Set(ran?.skills?.map(s => s.name));

              return (
                <ItemRow key={p.step}>
                  <ItemMain>
                    <ItemText>
                      <ItemName className="font-normal">
                        {FACTORY_STEPS.find(s => s.key === p.step)?.label}
                      </ItemName>
                      <ItemDetail className="font-mono">
                        {[
                          ...p.skills.map(n =>
                            ran && !loaded.has(n) ? `${n} (skipped)` : n,
                          ),
                          ...p.write.map(n => `+ ${n}`),
                        ].join('  ·  ') || 'No skill fits yet'}
                      </ItemDetail>
                    </ItemText>
                    {ran && (
                      <CheckIcon
                        size={13}
                        className="shrink-0 text-emerald-600"
                      />
                    )}
                  </ItemMain>
                </ItemRow>
              );
            })}
          </SettingsCard>
        </SettingsGroup>
      )}

      <SettingsGroup>
        <SettingsGroupHead>
          <SettingsGroupTitle>Log</SettingsGroupTitle>
        </SettingsGroupHead>
        <SettingsCard>
          {w.history.map((h, i) => (
            <ItemRow key={`${h.step}-${h.at}-${i}`}>
              <div className="flex min-w-0 flex-col gap-1 py-0.5">
                <span className="flex items-center gap-1.5 type-small text-muted-ink">
                  <CheckIcon size={12} className="text-emerald-600" />
                  <span className="font-medium text-ink">
                    {FACTORY_STEPS.find(s => s.key === h.step)?.label}
                  </span>
                  {h.model && <span>· {h.model}</span>}
                  <span className="text-muted-soft">
                    · {new Date(h.at).toLocaleString()}
                  </span>
                </span>
                <p className="type-body text-pretty whitespace-pre-wrap text-body-strong">
                  {h.summary}
                </p>
                {(!!h.skills?.length || !!h.tries) && (
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 type-caption text-muted-ink">
                    {h.skills?.map(s => (
                      <span key={s.name} className="flex items-center gap-1">
                        <SparklesIcon size={11} className="text-muted-soft" />
                        <span className="font-mono">{s.name}</span>
                        {!!s.version && (
                          <span className="text-muted-soft">v{s.version}</span>
                        )}
                        {s.from && (
                          <span className="text-muted-soft">
                            from{' '}
                            {FACTORY_STEPS.find(x => x.key === s.from)?.label}
                          </span>
                        )}
                        {s.changed && (
                          <span className="text-emerald-700 dark:text-emerald-400">
                            fixed
                          </span>
                        )}
                      </span>
                    ))}
                    {!!h.tries && (
                      <span className="text-amber-700 dark:text-amber-400">
                        after {h.tries} {h.tries === 1 ? 'refusal' : 'refusals'}
                      </span>
                    )}
                  </span>
                )}
                {h.proof.length > 0 && (
                  <span className="flex flex-wrap gap-1">
                    {h.proof.map(p => (
                      <Button
                        key={p}
                        variant="ghost"
                        size="xs"
                        className="font-mono"
                        onClick={() => onFile(p)}
                      >
                        {p}
                      </Button>
                    ))}
                  </span>
                )}
              </div>
            </ItemRow>
          ))}
          {w.refused && (
            <SettingsRow
              title="The host refused the last try"
              description={w.refused}
            />
          )}
          {w.history.length === 0 && !w.refused && (
            <EmptyState
              title="No steps finished yet"
              detail="Each step lands here, and in log.md, once the host has checked its proof."
            />
          )}
        </SettingsCard>
      </SettingsGroup>

      <WorkBreaker runs={w.breakerRuns ?? []} />
      <WorkQuestioners runs={w.questionerRuns ?? []} />

      <WorkQuestions questions={w.questions ?? []} />

      <SettingsGroup>
        <SettingsGroupHead>
          <SettingsGroupTitle>Where</SettingsGroupTitle>
        </SettingsGroupHead>
        <SettingsCard>
          <SettingsRow
            icon={<GitBranchIcon size={15} className="text-muted-ink" />}
            title={<span className="font-mono">{w.branch}</span>}
            description="Its own worktree and branch; the main checkout is left alone."
          >
            <CopyButton text={w.branch} label="Copy branch" />
          </SettingsRow>
          <SettingsRow
            title={<span className="font-mono">{w.id}</span>}
            description="This run's id."
          >
            <CopyButton text={w.id} label="Copy id" />
          </SettingsRow>
          {w.pr && (
            <SettingsRow title="Pull request" description={w.pr}>
              <Button
                variant="outline"
                size="sm"
                onClick={() => window.open(w.pr!, '_blank')}
              >
                Open
              </Button>
            </SettingsRow>
          )}
          {w.watchUntil && w.state === 'watching' && (
            <SettingsRow
              title="Watching for regressions"
              description={`Every hour until ${new Date(w.watchUntil).toLocaleString()}. A regression comes back as new work.`}
            />
          )}
          {w.source && (
            <SettingsRow
              title="Handed over"
              description={
                w.source.workId
                  ? 'By the watch on earlier work, which found a regression.'
                  : 'By an automation run.'
              }
            >
              {w.source.threadId && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onOpenThread(w.source!.threadId!)}
                >
                  Open the run
                </Button>
              )}
            </SettingsRow>
          )}
          <SettingsRow title="Goal" description={w.goal} />
        </SettingsCard>
      </SettingsGroup>
    </FactoryPage>
  );
}

const ASK_COPY = {
  spec: {
    detail:
      'Read spec.md and the checks below. Approving starts Repro; sending it back asks for a new spec.',
    yes: 'Approve spec',
  },
  merge: {
    detail:
      'Every check is proven, reviewed and verified. Approving merges the pull request; sending it back returns it to Build.',
    yes: 'Merge',
  },
} as const;

/** What the work waits on. Specs and merges are answered here; a question is answered in the thread. */
function AskCard({
  work: w,
  onAnswer,
  onFile,
  onOpenThread,
}: {
  work: FactoryWork;
  onAnswer: (approve: boolean, note: string) => void;
  onFile: (path: string) => void;
  onOpenThread: (threadId: string) => void;
}) {
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const kind = w.askKind;

  if (kind === 'spec' || kind === 'merge') {
    const copy = ASK_COPY[kind];

    return (
      <SettingsGroup>
        <SettingsCard>
          <SettingsRow title={w.ask} description={copy.detail}>
            {kind === 'spec' && w.files.some(f => f.path === 'spec.md') && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onFile('spec.md')}
              >
                spec.md
              </Button>
            )}
            {kind === 'merge' && w.pr && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => window.open(w.pr!, '_blank')}
              >
                Pull request
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSending(s => !s)}
            >
              Send back
            </Button>
            <Button size="sm" onClick={() => onAnswer(true, '')}>
              {copy.yes}
            </Button>
          </SettingsRow>
          {sending && (
            <div className="flex flex-col gap-2 py-3">
              <Textarea
                autoFocus
                value={note}
                onChange={e => setNote(e.target.value)}
                placeholder="What should change?"
                rows={3}
              />
              <div className="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSending(false)}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={!note.trim()}
                  onClick={() => {
                    onAnswer(false, note.trim());
                    setSending(false);
                    setNote('');
                  }}
                >
                  Send back
                </Button>
              </div>
            </div>
          )}
        </SettingsCard>
      </SettingsGroup>
    );
  }

  return (
    <SettingsGroup>
      <SettingsCard>
        <SettingsRow
          title={w.ask}
          description={
            kind === 'question'
              ? 'Answer it in its thread.'
              : 'Look at its thread, then let it go on.'
          }
        >
          {w.threadId && (
            <Button
              variant={kind === 'question' ? 'default' : 'outline'}
              size="sm"
              onClick={() => onOpenThread(w.threadId!)}
            >
              Open thread
            </Button>
          )}
          {kind === 'stopped' && (
            <Button size="sm" onClick={() => onAnswer(true, '')}>
              Go on
            </Button>
          )}
        </SettingsRow>
      </SettingsCard>
    </SettingsGroup>
  );
}

/**
 * How Factory works in a project, and how it gets better at it: the steps in order, each with its model, tools, rules
 * and the skills it has learned from runs. Skills that were corrected more often than they went well are raised first.
 */
function PlaybookPage({
  scope,
  step,
  onStep,
  folder,
  own,
  models,
  factoryModel,
  factoryModelId,
  factoryEffort,
  appPolicy,
  appNetwork,
  onSave,
}: {
  scope: ReactNode;
  onStep: (step: FactoryStep) => void;
  step: FactoryStep;
  folder: FactoryFolder | null;
  own: FactoryStepSettings;
  models: readonly ModelSummary[];
  factoryModel: string | null;
  factoryModelId: string | null;
  /** The effort Factory's threads run at, which a step on Factory's model follows. */
  factoryEffort: string | null;
  appPolicy: ApprovalPolicy;
  appNetwork: NetworkAccess;
  onSave: (next: FactoryStepSettings) => void;
}) {
  const [open, setOpen] = useState(false);
  const s = FACTORY_STEPS.find(x => x.key === step) ?? FACTORY_STEPS[0];
  const kit = folder?.steps.find(k => k.step === step);
  const others = (folder?.steps ?? []).filter(
    k => k.step !== step && k.skills.length > 0,
  );

  const {view: mcp} = useMcpView();
  const servers = (mcp?.servers ?? []).filter(x => x.state !== 'disabled');

  const all = (folder?.steps ?? []).flatMap(k =>
    k.skills.map(sk => ({step: k.step, skill: sk})),
  );

  const shaky = all.filter(x => x.skill.corrected > x.skill.used);

  return (
    <FactoryPage>
      <SettingsHeader
        title="Playbook"
        description={`The steps Factory takes in a project, and what it has learned to do them better. ${all.length} ${all.length === 1 ? 'skill' : 'skills'} learned so far.`}
      >
        {scope}
      </SettingsHeader>

      {shaky.length > 0 && (
        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>Worth a look</SettingsGroupTitle>
          </SettingsGroupHead>
          <SettingsGroupHint>
            Skills that were corrected more often than they went well. The step
            that owns one fixes it the next time it runs.
          </SettingsGroupHint>
          <SettingsCard>
            {shaky.map(x => (
              <SkillRow
                key={`${x.step}/${x.skill.name}`}
                skill={x.skill}
                from={FACTORY_STEPS.find(k => k.key === x.step)?.label}
              />
            ))}
          </SettingsCard>
        </SettingsGroup>
      )}

      <ol className="ml-1.5 flex flex-col border-l border-hairline-soft pl-5">
        {FACTORY_STEPS.map((k, i) => {
          const sk = folder?.steps.find(x => x.step === k.key)?.skills ?? [];
          const warn = sk.some(x => x.corrected > x.used);

          const active = open && k.key === step;

          return (
            <li
              key={k.key}
              className={cn(
                'relative my-0.5 rounded-xl transition-colors',
                active && 'bg-surface-soft ring-1 ring-hairline-soft',
              )}
            >
              {active && (
                <>
                  <span className="absolute inset-y-0 -left-[21px] w-0.5 rounded-full bg-primary" />
                  <span className="absolute top-4 -left-[25px] size-2.5 rounded-full bg-primary ring-4 ring-canvas" />
                </>
              )}
              <button
                type="button"
                aria-expanded={active}
                aria-current={active ? 'step' : undefined}
                onClick={() => {
                  if (active) {
                    setOpen(false);
                  } else {
                    onStep(k.key);
                    setOpen(true);
                  }
                }}
                className={cn(
                  'flex w-full items-center gap-3 rounded-xl px-3 text-left transition-colors',
                  active
                    ? 'py-3 type-body font-semibold text-ink'
                    : 'py-2 type-small text-muted-ink hover:bg-surface-soft',
                )}
              >
                <span
                  className={cn(
                    'tabular-nums',
                    active ? 'w-3 text-primary' : 'w-3 text-muted-soft',
                  )}
                >
                  {i + 1}
                </span>
                <span className="flex-1">{k.label}</span>
                {warn && (
                  <span
                    title="A skill here needs a look"
                    className="size-1.5 rounded-full bg-amber-500"
                  />
                )}
                {sk.length > 0 && (
                  <span className="type-caption text-muted-soft tabular-nums">
                    {sk.length}
                  </span>
                )}
              </button>
              {active && (
                <div className="flex min-w-0 flex-col gap-6 px-3 pt-1 pb-5">
                  <p className="type-small text-muted-ink">{s.does}</p>

                  <SettingsGroup>
                    <SettingsCard>
                      <SettingsRow
                        title="Model"
                        description="Each step runs in a turn of its own, so it can run on another model."
                      >
                        <ModelEffortPicker
                          align="end"
                          models={models}
                          defaultModelId={factoryModelId}
                          modelId={own.modelId}
                          effort={
                            own.effort ??
                            (own.modelId === null ? factoryEffort : null)
                          }
                          defaultLabel={`Factory's${factoryModel ? ` (${factoryModel})` : ''}`}
                          onChange={next => onSave({...own, ...next})}
                        />
                      </SettingsRow>
                      <SettingsRow
                        title="Approvals"
                        description="What this step may do without asking."
                      >
                        <ApprovalsPicker
                          align="end"
                          value={own.policy ?? null}
                          inherit={{label: "App's", value: appPolicy}}
                          heading="What may this step do on its own?"
                          onChange={policy => onSave({...own, policy})}
                        />
                      </SettingsRow>
                      <SettingsRow
                        title="Network"
                        description="Internet access for this step's commands."
                      >
                        <NetworkPicker
                          align="end"
                          value={own.network ?? null}
                          inherit={{label: "App's", value: appNetwork}}
                          heading="Internet access for this step's commands"
                          onChange={network => onSave({...own, network})}
                        />
                      </SettingsRow>
                      <SettingsRow
                        title="Every enabled MCP server"
                        description="Off to give this step only the servers it needs."
                      >
                        <Switch
                          checked={own.mcpServers === null}
                          onCheckedChange={all =>
                            onSave({
                              ...own,
                              mcpServers: all ? null : servers.map(x => x.name),
                            })
                          }
                          aria-label="Every enabled MCP server"
                        />
                      </SettingsRow>
                      {own.mcpServers !== null &&
                        servers.map(x => (
                          <SettingsRow key={x.name} title={x.name}>
                            <Switch
                              aria-label={`Use ${x.name}`}
                              checked={
                                own.mcpServers?.includes(x.name) ?? false
                              }
                              onCheckedChange={v =>
                                onSave({
                                  ...own,
                                  mcpServers: v
                                    ? [...(own.mcpServers ?? []), x.name]
                                    : (own.mcpServers ?? []).filter(
                                        n => n !== x.name,
                                      ),
                                })
                              }
                            />
                          </SettingsRow>
                        ))}
                    </SettingsCard>
                  </SettingsGroup>

                  <SettingsGroup>
                    <SettingsGroupHead>
                      <SettingsGroupTitle>
                        Rules · .factory/steps/{step}/RULES.md
                      </SettingsGroupTitle>
                    </SettingsGroupHead>
                    <SettingsCard>
                      {kit?.rules.map(r => (
                        <ItemRow key={r}>
                          <p className="type-body text-pretty text-body-strong">
                            {r}
                          </p>
                        </ItemRow>
                      ))}
                      {!kit?.rules.length && (
                        <EmptyState
                          title="No rules"
                          detail={`Add "- " lines to .factory/steps/${step}/RULES.md.`}
                        />
                      )}
                    </SettingsCard>
                  </SettingsGroup>

                  <SettingsGroup>
                    <SettingsGroupHead>
                      <SettingsGroupTitle>Skills it owns</SettingsGroupTitle>
                    </SettingsGroupHead>
                    {folder && !folder.learning && (
                      <SettingsGroupHint>
                        Turn on memory for this project to let steps learn
                        skills: n8n Loop keeps them with it.
                      </SettingsGroupHint>
                    )}
                    <SettingsCard>
                      {kit?.skills.map(k => (
                        <SkillRow key={k.name} skill={k} />
                      ))}
                      {!kit?.skills.length && (
                        <EmptyState
                          title="None yet"
                          detail="When this step works out something no skill covers, it writes one, and fixes it when a later step or you find it wrong."
                        />
                      )}
                    </SettingsCard>
                  </SettingsGroup>

                  {others.length > 0 && (
                    <SettingsGroup>
                      <SettingsGroupHead>
                        <SettingsGroupTitle>It can borrow</SettingsGroupTitle>
                      </SettingsGroupHead>
                      <SettingsCard>
                        {others.flatMap(k =>
                          k.skills.map(sk => (
                            <SkillRow
                              key={`${k.step}/${sk.name}`}
                              skill={sk}
                              from={
                                FACTORY_STEPS.find(x => x.key === k.step)?.label
                              }
                            />
                          )),
                        )}
                      </SettingsCard>
                    </SettingsGroup>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </FactoryPage>
  );
}

/** How a skill's uses went: Factory's, accepted first time or corrected. */
function skillRecord(s: FactoryStepSkill): string {
  const runs = s.used + s.corrected;
  const parts = [
    s.version ? `v${s.version}` : null,
    runs ? `went well ${s.used} of ${runs}` : 'not used yet',
    s.borrowedBy.length
      ? `borrowed by ${s.borrowedBy.map(k => FACTORY_STEPS.find(x => x.key === k)?.label ?? k).join(', ')}`
      : null,
  ];

  return parts.filter(Boolean).join(' · ');
}

function SkillRow({skill, from}: {skill: FactoryStepSkill; from?: string}) {
  return (
    <ItemRow>
      <ItemMain>
        <ItemIcon>
          <SparklesIcon size={15} />
        </ItemIcon>
        <ItemText>
          <ItemName className="font-mono">{skill.name}</ItemName>
          {skill.description && <ItemDetail>{skill.description}</ItemDetail>}
        </ItemText>
        <span
          className={cn(
            'shrink-0 type-caption',
            skill.corrected > skill.used
              ? 'text-amber-700 dark:text-amber-400'
              : 'text-muted-soft',
          )}
        >
          {from ? `${from} · ` : ''}
          {skillRecord(skill)}
        </span>
      </ItemMain>
    </ItemRow>
  );
}

function FilePage({
  scope,
  title,
  description,
  text,
}: {
  scope: ReactNode;
  title: string;
  description: string;
  text: string;
}) {
  return (
    <FactoryPage>
      <SettingsHeader title={title} description={description}>
        {scope}
      </SettingsHeader>
      <SettingsGroup>
        <SettingsCard>
          <div className="py-3 type-body">
            {text.trim() ? (
              <Markdown text={text} />
            ) : (
              <p className="text-muted-soft">Empty.</p>
            )}
          </div>
        </SettingsCard>
      </SettingsGroup>
    </FactoryPage>
  );
}

function SettingsPageView({
  project,
  settings,
  models,
  defaultModelId,
  onSave,
  scope,
}: {
  project: Project;
  settings: FactorySettings;
  models: readonly ModelSummary[];
  defaultModelId: string | null;
  onSave: (patch: Partial<FactorySettings>) => void;
  scope: ReactNode;
}) {
  const fallback = models.find(m => m.id === defaultModelId);

  return (
    <FactoryPage>
      <SettingsHeader
        title="Factory"
        description={`Give ${project.name} a goal and Factory does the whole job: spec, repro, build, prove, review, verify, PR and merge, each in its own worktree. Everything it does is committed under .factory/.`}
      >
        {scope}
      </SettingsHeader>
      <SettingsGroup>
        <SettingsCard>
          <SettingsRow
            title={`Factory for ${project.name}`}
            description={
              settings.enabled
                ? 'On. Its rules, memory and lessons are in .factory/ in the repository; the skills its steps learn are kept by n8n Loop.'
                : 'Turning it on writes .factory/ into the repository: rules per step and its own memory. Each piece commits its spec, proof and lessons there.'
            }
          >
            <Switch
              checked={settings.enabled}
              onCheckedChange={enabled => onSave({enabled})}
              aria-label="Factory for this project"
            />
          </SettingsRow>
          {settings.enabled && (
            <>
              <SettingsRow
                title="Merging"
                description="Factory asks before it merges unless you let it merge proven, verified work on its own."
              >
                <ChipSelect
                  align="end"
                  label={
                    settings.merge === 'ask' ? 'Ask me' : 'Merge on its own'
                  }
                  value={settings.merge}
                  onValueChange={v => onSave({merge: v as 'ask' | 'auto'})}
                  options={[
                    {value: 'ask', label: 'Ask me'},
                    {value: 'auto', label: 'Merge on its own'},
                  ]}
                />
              </SettingsRow>
              <SettingsRow
                title="Model"
                description="What Factory's threads run on."
              >
                <ModelEffortPicker
                  align="end"
                  models={models}
                  defaultModelId={defaultModelId}
                  modelId={settings.modelId}
                  effort={settings.effort ?? null}
                  defaultLabel={
                    fallback ? `Default (${fallback.name})` : 'Default model'
                  }
                  onChange={next => onSave(next)}
                />
              </SettingsRow>
              <SettingsRow
                title="Breaker"
                description="After Prove, an agent on the questioners' model tries to break the change, and sends it back to Build with a repro when it does."
              >
                <Switch
                  checked={settings.breaker !== false}
                  onCheckedChange={breaker => onSave({breaker})}
                  aria-label="Breaker"
                />
              </SettingsRow>
              <SettingsRow
                title="Watch after merging"
                description="An automation checks Sentry, PostHog, Slack and CI every hour, and hands a regression back to Factory."
              >
                <ChipSelect
                  align="end"
                  label={
                    settings.watchHours
                      ? `For ${settings.watchHours} hours`
                      : "Don't watch"
                  }
                  value={String(settings.watchHours)}
                  onValueChange={v => onSave({watchHours: Number(v)})}
                  options={[
                    {value: '0', label: "Don't watch"},
                    {value: '6', label: 'For 6 hours'},
                    {value: '24', label: 'For 24 hours'},
                    {value: '48', label: 'For 48 hours'},
                    {value: '168', label: 'For a week'},
                  ]}
                />
              </SettingsRow>
            </>
          )}
        </SettingsCard>
      </SettingsGroup>
    </FactoryPage>
  );
}
