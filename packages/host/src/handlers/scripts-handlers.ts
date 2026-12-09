import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';

type ScriptsHandlers = Pick<
  Handlers,
  | 'listScripts'
  | 'createScript'
  | 'updateScript'
  | 'deleteScript'
  | 'createHook'
  | 'updateHook'
  | 'deleteHook'
  | 'runScript'
  | 'stopScript'
>;

export function scriptsHandlers(ctx: AppContext): ScriptsHandlers {
  const {store, scripts} = ctx;

  return {
    listScripts(place) {
      const project = store.project(place.projectId);

      return {
        scripts: project?.scripts ?? [],
        hooks: project?.hooks ?? [],
        runs: scripts.runsForPlace(place),
      };
    },

    createScript(projectId, input) {
      const created = store.addProjectScript(projectId, input);
      ctx.events.push('scriptsChanged', {projectId});

      return created;
    },

    updateScript(projectId, input) {
      const updated = store.updateProjectScript(projectId, input);
      ctx.events.push('scriptsChanged', {projectId});

      return updated;
    },

    deleteScript(projectId, scriptId) {
      store.removeProjectScript(projectId, scriptId);
      scripts.removeItem(projectId, scriptId);
    },

    createHook(projectId, input) {
      const created = store.addProjectHook(projectId, input);
      ctx.events.push('scriptsChanged', {projectId});
      void ctx.commitWatch?.refresh();

      return created;
    },

    updateHook(projectId, input) {
      const updated = store.updateProjectHook(projectId, input);
      ctx.events.push('scriptsChanged', {projectId});
      void ctx.commitWatch?.refresh();

      return updated;
    },

    deleteHook(projectId, hookId) {
      store.removeProjectHook(projectId, hookId);
      scripts.removeItem(projectId, hookId);
      void ctx.commitWatch?.refresh();
    },

    runScript(place, input) {
      return scripts.run(place, input);
    },

    stopScript(place, input) {
      return scripts.stop(place, input.id);
    },
  };
}
