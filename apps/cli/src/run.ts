import {randomUUID} from 'node:crypto';

import {
  type AgentRecord,
  type AgentStore,
  agentTools,
  Jobs,
  type MemoryModel,
  mergeProviders,
  runScriptTool,
  Session,
  type ToolProvider,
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

const SCRIPT_MODE_SECTION = {
  slot: 'mcp' as const,
  title: 'Script mode',
  body: 'Use `run_script` for all file reads, listings, searches, edits, image viewing (`fs.readImage`), and shell commands: run the whole workflow in one JS program (`fs.list`, `fs.read`, `fs.readImage`, `fs.search`, `fs.edit`, `fs.multiEdit`, `fs.write`, and `sh`) using `Promise.all` for independent calls. Never return whole file contents from `run_script`; keep raw data in `state`, extract only the relevant snippets/counts, and perform edits and verification inside the script.',
};

// The base prompt says to ask the user when a request is ambiguous; a headless run has no one to ask and no ask_user.
const HEADLESS_SECTION = {
  slot: 'ask' as const,
  title: 'Working unattended',
  body: `This run is headless: nobody reads questions or answers them until it ends, so there is no user to ask.
- When something is ambiguous, choose the reading that best fits the literal text of the task and the data you were given, and carry on. Don't stop to ask, and don't leave the choice open.
- Follow the task's stated rules, names, formats and paths exactly, even where another choice seems more sensible. Keep identifiers in exactly the shape the task or its examples show.
- Before you finish, go back through the task text line by line and check every stated requirement and constraint against what you actually produced: run it, read the output files, and fix whatever doesn't match.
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
}

/** Runs one headless CLI turn with desktop-parity Session wiring (minus MCPs, browser, and UI tools). */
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

  const providers: ToolProvider[] = [{tools: {}, sections: [HEADLESS_SECTION]}];

  if (options.subagents) {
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

    providers.push(
      agentTools({
        model: main.model,
        modelName: main.label,
        providerOptions: main.providerOptions,
        modelHarness: main.modelHarness,
        sandbox,
        services: [],
        fullAgents: true,
        scriptMode: options.scriptMode,
        maxSteps: options.maxSteps,
        store,
        parentId: sessionId,
      }),
    );
  }

  if (options.scriptMode) {
    providers.push({
      omitBuiltins: true,
      tools: {
        run_script: runScriptTool({namespaces: []}),
      },
      sections: [SCRIPT_MODE_SECTION],
    });
  }

  const extraTools = mergeProviders(...providers);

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
    id: sessionId,
    model: main.model,
    modelId: main.id,
    providerOptions: main.providerOptions,
    modelHarness: main.modelHarness,
    sandbox,
    jobs,
    modelInputs: main.inputs,
    contextWindow: main.contextWindow,
    policy: options.policy,
    maxSteps: options.maxSteps,
    history: loaded ? [...loaded.messages] : undefined,
    loadTools: async () => extraTools,
    watchWorkspace: true,
    memory: options.memory && memoryModel ? {model: memoryModel} : false,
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
