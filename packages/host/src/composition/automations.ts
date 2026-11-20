import {copyFileSync, existsSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';

import type {Automation} from '@n8n-loop/protocol/host-api/automations';

import type {AppContext} from '../app-context';
import {AutomationScheduler} from '../automations/automations';
import {saveAttachment} from '../threads/attachments';
import {threadOwnSettings} from '../threads/thread-defaults';

/** The scheduler for saved prompts, each run in a thread of its own. Started by the caller. */
export function composeAutomations(ctx: AppContext): AutomationScheduler {
  const {store, env} = ctx;

  return new AutomationScheduler({
    dataDir: env.dataDir,
    projectExists: projectId => !!store.project(projectId),
    startRun: automation => startAutomationRun(ctx, automation),
    busy: threadId => ctx.threads.status(threadId) !== 'idle',
    threadExists: threadId => !!store.thread(threadId),
    events: threadId => ctx.threads.peekEvents(threadId),
    saveFile: (dir, input) => saveAttachment(dir, input, env.images),
    automationOf: threadId => store.thread(threadId)?.automationId,
    markUnread: threadId => {
      if (ctx.attention.markUnread(threadId)) ctx.broadcastWorkspace();
    },
    notify: ({title, body, threadId}) => {
      if (!env.desktop?.notify || env.desktop.isFocused()) return;
      env.desktop.notify({
        title,
        body,
        ...(threadId && {
          onClick: () => {
            const meta = store.thread(threadId);
            if (meta) ctx.activate(meta.projectId, threadId);
          },
        }),
      });
    },
    changed: () => ctx.events.push('automationsChanged', null),
  });
}

/**
 * Makes an automation's run: a thread in its project that keeps the automation's model, policy and MCP servers, and
 * starts its turn without opening it. Throws, before making the thread, when the project can't run (no model or key).
 */
function startAutomationRun(ctx: AppContext, automation: Automation): string {
  const {store, settings} = ctx;
  const model = automation.modelId
    ? settings.model(automation.modelId)
    : settings.modelFor(null);

  if (!model)
    throw new Error(
      automation.modelId
        ? 'Its model was removed from Settings.'
        : 'There is no model to run it on. Add one in Settings.',
    );
  // Throws, saying why, when the project has no folder or the model has no key.
  ctx.runtime(automation.projectId, null);

  const placement = ctx.env.cloudOnly ? 'cloud' : 'local';
  const thread = store.createThread(
    automation.projectId,
    automation.name,
    model.id,
    undefined,
    placement,
    {
      // What the automation leaves unset is kept from Settings as they are now, as for any thread.
      ...threadOwnSettings(settings, model.id),
      automationId: automation.id,
      policy: automation.policy,
      ...(automation.mcpServers && {mcpServers: automation.mcpServers}),
      ...(automation.effort && {effort: automation.effort}),
      ...(automation.network && {network: automation.network}),
    },
  );

  try {
    const attachments = automation.attachments ?? [];
    const from = ctx.automations.filesDir(automation.id);
    const to = store.attachmentsDir(thread.id);

    // Each run gets its own copies, so the thread keeps them if the automation's files change.
    if (attachments.length) mkdirSync(to, {recursive: true});

    for (const a of attachments) {
      if (!existsSync(join(from, a.id)))
        throw new Error(`Its file ${a.name} is missing. Attach it again.`);
      copyFileSync(join(from, a.id), join(to, a.id));
    }

    ctx.startTurn(thread.id, {text: automation.prompt, attachments});
  } catch (err) {
    ctx.threads.discard(thread.id);
    store.deleteThread(thread.id);
    throw err;
  }

  ctx.broadcastWorkspace();

  return thread.id;
}
