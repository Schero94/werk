import {
  type Automation,
  type AutomationInput,
  type AutomationsView,
  STILL_GOING,
} from '@n8n-loop/protocol/host-api/automations';
import type {Bot, BotsView} from '@n8n-loop/protocol/host-api/bots';
import type {AppSettings, Workspace} from '@n8n-loop/protocol/host-api/types';

import {BotPages} from '@/features/bots/bot-pages';
import {useFeatureFlag} from '@/features/feature-flags';
import type {MemoryData} from '@/features/memory';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {dismissNotice, notify, showNotice} from '@/lib/notify';

import {AutomationPage} from './automation-page';
import {AutomationsPage} from './automations-page';
import {EditPage} from './edit-page';
import type {HubView} from './hub-view';
import {InboxPage} from './inbox-page';
import {newAutomation} from './new-automation';
import type {Inbox} from './use-inbox';

/** The Inbox, Automations and Bots pages, whichever `hub` says; they talk to the host themselves. */
export function HubPages({
  hub,
  onHub,
  view,
  workspace,
  settings,
  memory,
  inbox,
  bots,
  onOpenBot,
  onOpenThread,
  onOpenMemory,
}: {
  hub: HubView;
  onHub: (next: HubView) => void;
  view: AutomationsView | null;
  workspace: Workspace;
  settings: AppSettings;
  /** Long-term memory, for the suggestions waiting on the user. */
  memory: MemoryData;
  /** The Inbox's entries and the one picked in its sidebar. */
  inbox: Inbox;
  bots: BotsView | null;
  onOpenBot: (bot: Bot) => void;
  onOpenThread: (threadId: string) => void;
  onOpenMemory: () => void;
}) {
  const models = settings.models;
  const defaultModelId = settings.defaultModelId ?? null;
  const botsOn = useFeatureFlag('bots');

  /** Every automation becomes a bot; the Bots page opens on them. */
  const moveToBots = async () => {
    try {
      const made = await host.moveAutomationsToBots(null);
      const left = (await host.listAutomations()).automations.length;
      notify(
        left
          ? `Moved ${made.length}; ${left} couldn't move and stayed automations`
          : `Moved ${made.length} to Bots`,
        left ? 'error' : undefined,
      );

      if (made.length) onHub({page: 'bots'});
    } catch (err) {
      notify(ipcErrorMessage(err), 'error');
    }
  };

  const save = async (id: string | null, input: AutomationInput) => {
    try {
      const saved = await host.saveAutomation(id, input);

      return saved;
    } catch (err) {
      notify(ipcErrorMessage(err), 'error');

      return null;
    }
  };

  const toggle = (a: Automation, enabled: boolean) =>
    void save(a.id, {...a, enabled}).then(
      saved =>
        saved &&
        notify(enabled ? `${a.name} is on its schedule` : `${a.name} paused`),
    );

  /** Run now. While the last run is still going, offers to start another alongside it. */
  const runNow = (a: Automation, anyway = false) =>
    void host
      .runAutomation(a.id, anyway)
      .then(() => notify(`Started ${a.name}`))
      .catch((err: unknown) => {
        const message = ipcErrorMessage(err);
        if (anyway || !message.includes(STILL_GOING))
          return notify(message, 'error');

        const id = showNotice({
          tone: 'warning',
          title: STILL_GOING,
          lines: ['Run it again anyway? Both runs carry on.'],
          duration: 8000,
          actions: [
            {
              label: 'Run again',
              primary: true,
              onClick: () => {
                dismissNotice(id);
                runNow(a, true);
              },
            },
          ],
        });
      });

  switch (hub.page) {
    case 'bots':
    case 'bot':
      return (
        <BotPages
          page={hub}
          view={bots}
          workspace={workspace}
          onBots={() => onHub({page: 'bots'})}
          onEdit={(id, draft) =>
            onHub({page: 'bot', id, ...(draft && {draft})})
          }
          onOpenBot={onOpenBot}
          onOpenThread={onOpenThread}
        />
      );
    case 'inbox':
      return (
        <InboxPage
          inbox={inbox}
          projects={workspace.projects}
          models={models}
          defaultModelId={defaultModelId}
          memory={memory}
          threads={workspace.threads}
          onOpenMemory={onOpenMemory}
          onOpenAutomation={id => onHub({page: 'automation', id})}
          onOpenThread={onOpenThread}
        />
      );
    case 'automations':
      return (
        <AutomationsPage
          view={view}
          workspace={workspace}
          onOpen={id => onHub({page: 'automation', id})}
          onNew={idea => onHub({page: 'edit', id: null, idea})}
          onToggle={toggle}
          {...(botsOn && {onMove: moveToBots})}
        />
      );

    case 'automation': {
      const a = view?.automations.find(x => x.id === hub.id);
      if (!a) return null;

      return (
        <AutomationPage
          automation={a}
          runs={view!.runs.filter(r => r.automationId === a.id)}
          threads={workspace.threads}
          project={workspace.projects.find(p => p.id === a.projectId)}
          models={models}
          defaultModelId={defaultModelId}
          onBack={() => onHub({page: 'automations'})}
          onEdit={() => onHub({page: 'edit', id: a.id})}
          onToggle={on => toggle(a, on)}
          onRunNow={() => runNow(a)}
          onDelete={() => {
            if (
              !confirm(
                `Delete the automation "${a.name}"? Its runs stay as threads in their project.`,
              )
            )
              return;
            void host
              .deleteAutomation(a.id)
              .then(() => onHub({page: 'automations'}))
              .catch((err: unknown) => notify(ipcErrorMessage(err), 'error'));
          }}
          onOpenThread={onOpenThread}
        />
      );
    }

    case 'edit': {
      const existing = hub.id
        ? view?.automations.find(x => x.id === hub.id)
        : undefined;

      if (hub.id && !existing) return null;
      // A new one goes in the project the user is in, or the first one.
      const projectId =
        workspace.activeProjectId ?? workspace.projects[0]?.id ?? '';

      return (
        <EditPage
          key={hub.id ?? `new:${hub.idea ?? ''}`}
          initial={
            existing ?? newAutomation(projectId, hub.idea, settings.policy)
          }
          existing={existing}
          projects={workspace.projects}
          models={models}
          defaultModelId={defaultModelId}
          appNetwork={settings.network}
          onCancel={() =>
            onHub(
              existing
                ? {page: 'automation', id: existing.id}
                : {page: 'automations'},
            )
          }
          onSave={async input => {
            const saved = await save(hub.id, input);
            if (saved) onHub({page: 'automation', id: saved.id});
          }}
        />
      );
    }
  }
}
