import {randomUUID} from 'node:crypto';
import {homedir} from 'node:os';

import {
  type AgentRecord,
  type AgentStore,
  harnessSessionOptions,
  harnessTools,
  HARNESS_DEFAULTS,
  Jobs,
  type MemoryModel,
  mergeProviders,
  Session,
} from '@n8n-loop/core';
import type {CoreEvent} from '@n8n-loop/protocol';
import {LocalSandbox} from '@n8n-loop/sandbox';

import type {CliOptions} from './args.ts';
import {
  type ResolvedCliModel,
  resolveCliModel,
  resolveMemoryModel,
} from './model.ts';
import {type CliResult, createOutputWriter} from './output.ts';
import {
  defaultSessionDir,
  loadSession,
  saveSession,
  type SessionMeta,
} from './sessions.ts';

// The base prompt says to ask the user when a request is ambiguous; a headless run has no one to ask and no ask_user.
const HEADLESS_SECTION = {
  slot: 'ask' as const,
  title: 'Working unattended',
  body: `This run is headless: nobody reads questions or answers them until it ends, so there is no user to ask.
- When something is ambiguous, choose the reading that best fits the literal text of the task and the data you were given, and carry on. Don't stop to ask, and don't leave the choice open.
- Follow the task's stated rules, names, formats and paths exactly, even where another choice seems more sensible. Keep identifiers in exactly the shape the task or its examples show.
- Before you finish, go back through the task text line by line and check every stated requirement and constraint against what you actually produced: run it, read the output files, and fix whatever doesn't match.
- If you notice a rule or check your answer might break, fix the answer so it no longer breaks it before you finish. Listing it as a caveat, weak point or open question doesn't count as handling it.
- Finish the work in this run. Don't end with a plan, a question, or a note about what you're unsure of in place of resolving it.`,
};

export interface RunCliDeps {
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  writeStdout?: (chunk: string) => void;
  writeStderr?: (chunk: string) => void;
  onEvent?: (event: CoreEvent) => void;
  /** Test hook: inject a pre-built main model instead of resolving from catalog/env. */
  mainModel?: ResolvedCliModel;
  /** Test hook: inject a pre-built memory model instead of resolving from catalog/env. */
  memoryModel?: MemoryModel;
  /** Test hook: the home folder skills are read from (`~/.agents/skills` and the like). */
  home?: string;
}

/**
 * Runs one headless turn on the harness the desktop app runs (core's `harnessTools` and `harnessSessionOptions`):
 * the same subagents, skills, script mode, limits and memory. What the app adds on top (connected services, the
 * browser, asking the user, pages, bots, long-term memory) isn't here; "Working unattended" is the CLI's own.
 */
export async function runCli(
  options: CliOptions,
  prompt: string,
  deps: RunCliDeps = {},
): Promise<CliResult> {
  const env = deps.env ?? process.env;
  const sessionDir = options.sessionDir ?? defaultSessionDir();

  const main =
    deps.mainModel ??
    resolveCliModel({
      spec: options.model,
      effort: options.effort,
      baseUrl: options.baseUrl,
      ...(options.contextLimit ? {contextLimit: options.contextLimit} : {}),
      env,
    });

  const memoryModel: MemoryModel | undefined = options.memory
    ? (deps.memoryModel ??
      resolveMemoryModel({
        mainSpec: options.model,
        memorySpec: options.memoryModel,
        baseUrl: options.baseUrl,
        env,
      }))
    : undefined;

  const loaded =
    options.resume && options.sessionPersistence
      ? loadSession(options.resume, sessionDir)
      : undefined;

  const sessionId = loaded?.meta.id ?? randomUUID();
  const createdAt = loaded?.meta.createdAt ?? Date.now();

  const sandbox = new LocalSandbox({
    root: options.cwd,
    isolation: 'auto',
    allowNetwork: 'full',
  });

  const jobs = new Jobs();
  const writer = createOutputWriter(
    options.output,
    deps.writeStdout,
    deps.writeStderr,
  );

  const records = new Map<string, AgentRecord>();
  const store: AgentStore = {
    load: id => {
      const record = records.get(id);

      return record ? structuredClone(record) : undefined;
    },
    save: record => {
      records.set(record.id, structuredClone(record));
    },
  };

  const harness = harnessTools({
    ...(options.subagents && {
      subagents: {
        model: main.model,
        modelName: main.label,
        providerOptions: main.providerOptions,
        modelHarness: main.modelHarness,
        sandbox,
        // Like the app's "subagents can do what the thread can" setting, its default.
        fullAgents: true,
        limits: {...HARNESS_DEFAULTS, subagentMaxSteps: options.maxSteps},
        store,
        parentId: sessionId,
      },
    }),
    // The workspace's skills and the user's own, as the app reads them for a project in this folder.
    skills: {projectDirs: [options.cwd], home: deps.home ?? homedir()},
    scriptMode: options.scriptMode,
  });

  const extraTools = harness.then(tools =>
    mergeProviders(tools, {tools: {}, sections: [HEADLESS_SECTION]}),
  );

  let persistChain: Promise<void> = Promise.resolve();

  const persistHistory = (history: Session['history']): void => {
    if (!options.sessionPersistence) return;

    const meta: SessionMeta = {
      id: sessionId,
      cwd: options.cwd,
      model: main.id,
      createdAt,
      updatedAt: Date.now(),
    };

    const snapshot = [...history];
    persistChain = persistChain
      .then(() => saveSession(meta, snapshot, sessionDir).then(() => undefined))
      .catch(error => {
        const writeErr = deps.writeStderr ?? (c => process.stderr.write(c));
        writeErr(`[session] save failed: ${String(error)}\n`);
      });
  };

  let lastAssistantText = '';

  const session = new Session({
    ...harnessSessionOptions({
      model: {
        model: main.model,
        modelId: main.id,
        providerOptions: main.providerOptions,
        modelHarness: main.modelHarness,
        inputs: main.inputs,
        contextWindow: main.contextWindow,
      },
      policy: options.policy,
      limits: {maxSteps: options.maxSteps},
      memory: options.memory ? memoryModel : false,
      loadTools: () => extraTools,
    }),
    id: sessionId,
    sandbox,
    jobs,
    history: loaded ? [...loaded.messages] : undefined,
    onEvent(event) {
      if (event.type === 'assistant.delta') {
        lastAssistantText += event.text;
      }

      writer.onEvent(event);
      deps.onEvent?.(event);
    },
    onCheckpoint() {
      persistHistory(session.history);
    },
  });

  const startedAt = Date.now();

  try {
    const turn = await session.run(prompt, deps.signal);

    // Wait for any background Observer/Reflector run so observations are persisted.
    await session.settled();
    persistHistory(session.history);
    await persistChain;

    const result: CliResult = {
      sessionId,
      status: turn.status,
      text: lastAssistantText,
      usage: turn.usage,
      durationMs: Date.now() - startedAt,
      ...(turn.error ? {error: turn.error} : {}),
    };

    writer.finish(result);

    return result;
  } finally {
    session.dispose();
    jobs.stopAll();
  }
}
