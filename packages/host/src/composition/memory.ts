import {type MemoryModel, scanSkills} from '@n8n-loop/core';
import {memoryScopeKey} from '@n8n-loop/protocol';

import type {AppContext} from '../app-context';
import type {HostEnv} from '../env';
import type {HostEvents} from '../events';
import {MemoryWatch} from '../memory-watch';
import {MemoryCallLog} from '../memory-watch/call-log';
import {eventsTranscript} from '../memory-watch/transcript';
import {DREAM_THREAD_ID, Dreamer} from '../memory/dreaming';
import {memoryOn, projectMemoryScopes} from '../memory/long-term-memory';
import {importLegacyMemory} from '../memory/memory-import';
import {goneFromCode, readMemorySource} from '../memory/memory-source';
import {SkillWatch} from '../memory/skill-watch';
import {JsonMemoryStore} from '../stores/memory-store';
import type {SettingsStore} from '../stores/settings-store';
import {SkillStores} from '../stores/skill-store';
import type {WorkspaceStore} from '../stores/workspace-store';
import type {UsageLog} from '../usage-log';

/** Recent threads read once to start the counts of everyday words in messages and commands. */
const WORD_COUNT_THREADS = 150;

/** What memory's parts ask of the host, all asked later than they're made. */
export interface MemoryDeps {
  env: HostEnv;
  settings: SettingsStore;
  store: WorkspaceStore;
  events: HostEvents;
  /** Where memory watch's calls are counted, as each thread's suggestions. */
  usageLog: UsageLog;
  /** The model memory runs on for a thread; throws when the project can't run. */
  memoryModel(
    projectId: string,
    threadId: string | null,
  ): ReturnType<AppContext['runtime']>['memoryModel'];
  /** The project's folders, where its skills folders live. */
  skillDirs(projectId: string): readonly string[];
  /** The project's learned skills; none while its memory is off. */
  learnedFor(projectId: string): ReturnType<AppContext['learnedFor']>;
}

/** Long-term memory and what keeps it: the daily pass, the watch over threads, and learned skills. */
export interface MemoryParts {
  memory: JsonMemoryStore;
  memoryCalls: MemoryCallLog;
  learnedSkills: SkillStores;
  skillWatch: SkillWatch;
  dreamer: Dreamer;
  memoryWatch: MemoryWatch;
}

/** Makes memory's parts and starts them: the daily pass, the first count of everyday words, legacy memory taken in. */
export function composeMemory(deps: MemoryDeps): MemoryParts {
  const {env, settings, store} = deps;
  const push = deps.events.push.bind(deps.events);

  const memoryCalls = new MemoryCallLog(env.dataDir);
  const memory = new JsonMemoryStore(env, () => settings.secretValues());
  const learnedSkills = new SkillStores(env.dataDir, () =>
    settings.secretValues(),
  );

  const skillWatch = new SkillWatch({
    storeFor: threadId => {
      const projectId = store.thread(threadId)?.projectId;

      return projectId ? deps.learnedFor(projectId) : undefined;
    },
  });

  memory.watch(() => push('memoryChanged', null));

  const memoryWatch = new MemoryWatch({
    dataDir: env.dataDir,
    memory,
    mode: () => settings.memoryWatch,
    memoryOn: projectId => memoryOn(store, projectId),
    scopes: projectId => projectMemoryScopes(store, projectId),
    rules: () => settings.rules,
    secrets: () => settings.secretValues(),
    projectOf: threadId => store.thread(threadId)?.projectId,
    agentSavesFreely: () => !settings.memoryAskFirst,
    model: (projectId, threadId) => {
      try {
        const model = deps.memoryModel(projectId, threadId);

        return (
          model &&
          countedAsSuggestions(model, deps.usageLog, projectId, threadId)
        );
      } catch {
        return undefined;
      }
    },
  });

  const dreamer = new Dreamer({
    env,
    memory,
    scopes: async () => [
      {kind: 'user'},
      ...store.projects.flatMap(p => {
        if (!memoryOn(store, p.id)) return [];
        const s = projectMemoryScopes(store, p.id);

        return [s.project, ...s.alsoRead];
      }),
      ...(await memory.scopes())
        .map(s => s.scope)
        .filter(s => s.kind === 'system'),
    ],
    readSource: async (scope, from) => readMemorySource(store, scope, from),
    skills: async scope => {
      const project = store.projects.find(
        p =>
          memoryOn(store, p.id) &&
          memoryScopeKey(projectMemoryScopes(store, p.id).project) ===
            memoryScopeKey(scope),
      );

      if (!project) return undefined;
      const others = [
        ...(
          await scanSkills(
            deps.skillDirs(project.id),
            undefined,
            env.appSkillsDir,
          )
        ).values(),
      ].map(s => ({name: s.name, description: s.description}));

      return {store: learnedSkills.for(scope), others};
    },
    gone: (scope, entries) => goneFromCode(store, scope, entries),
    seen: () => memoryWatch.seen(),
    recentThreads: async (scope, since) =>
      store.threads
        .filter(t => t.updatedAt >= since && !t.archivedAt)
        .filter(t => {
          if (scope.kind === 'user') return true;
          if (scope.kind === 'system') return false;
          const s = projectMemoryScopes(store, t.projectId);

          return [s.project, ...s.alsoRead].some(
            x => memoryScopeKey(x) === memoryScopeKey(scope),
          );
        })
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map(t => t.id),
    model: () => {
      for (const p of store.projects) {
        try {
          const m = deps.memoryModel(p.id, null);
          if (m) return m;
        } catch {
          // No model for this project yet; try the next.
        }
      }

      return undefined;
    },
    transcript: async threadId => {
      try {
        return eventsTranscript(store.loadThread(threadId).events);
      } catch {
        return undefined;
      }
    },
  });

  dreamer.start();
  countWords(store, memoryWatch);
  importLegacy(deps, memory, memoryWatch);

  return {memory, memoryCalls, learnedSkills, skillWatch, dreamer, memoryWatch};
}

/**
 * The memory model as memory watch uses it, its calls counted for the usage page: from a thread, as that thread's
 * suggestions; a cleanup the user asked for, with no thread, as tidying memory.
 */
function countedAsSuggestions(
  model: MemoryModel,
  usageLog: UsageLog,
  projectId: string,
  threadId: string | null,
): MemoryModel {
  const before = model.onCall;

  return {
    ...model,
    onCall: call => {
      before?.(call);
      if (!call.inputTokens && !call.outputTokens) return;
      usageLog.add({
        threadId: threadId ?? DREAM_THREAD_ID,
        projectId,
        source: threadId ? 'suggestions' : 'dreaming',
        ...(call.model && {model: call.model}),
        usage: {
          inputTokens: call.inputTokens,
          outputTokens: call.outputTokens,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      });
    },
  };
}

/** Fills the counts of everyday words from recent threads, once, a thread at a time so the app stays responsive. */
function countWords(store: WorkspaceStore, memoryWatch: MemoryWatch): void {
  if (!memoryWatch.needsWordCounts()) return;
  const recent = [...store.threads]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, WORD_COUNT_THREADS);

  const next = (i: number) => {
    const meta = recent[i];
    if (!meta) return memoryWatch.countedWords();

    try {
      memoryWatch.countThread(meta.id, store.peekEvents(meta.id));
    } catch {
      // A thread that can't be read is skipped.
    }

    setTimeout(() => next(i + 1), 50).unref?.();
  };

  setTimeout(() => next(0), 10_000).unref?.();
}

/** Memory an earlier copy of the app's data left behind, taken in once. */
function importLegacy(
  {env, store}: Pick<MemoryDeps, 'env' | 'store'>,
  memory: JsonMemoryStore,
  watch: MemoryWatch,
): void {
  for (const legacyDir of env.legacyDataDirs ?? [])
    void importLegacyMemory({
      legacyDir,
      dataDir: env.dataDir,
      memory,
      watch,
      remotes: store.projects.flatMap(p =>
        p.sources.flatMap(s =>
          s.kind === 'folder' && s.repo?.remote
            ? [{path: s.path, remote: s.repo.remote}]
            : [],
        ),
      ),
    })
      .then(done => {
        if (done)
          console.info(
            `[memory] took in ${done.entries} entries from ${legacyDir} (${done.moved} moved to a renamed repository, ${done.rejections} rejections).`,
          );
      })
      .catch(error =>
        console.warn(`[memory] could not take in ${legacyDir}:`, error),
      );
}
