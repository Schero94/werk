import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';
import {factoryOf} from '../factory';

type FactoryHandlers = Pick<
  Handlers,
  | 'listFactory'
  | 'saveFactory'
  | 'factoryFolder'
  | 'startFactoryWork'
  | 'answerFactoryWork'
  | 'removeFactoryWork'
  | 'factoryFile'
>;

export function factoryHandlers(ctx: AppContext): FactoryHandlers {
  const factory = factoryOf(ctx);

  return {
    listFactory: () => factory.view(),
    saveFactory: (projectId, input) => factory.save(projectId, input),
    factoryFolder: projectId => factory.folder(projectId),
    startFactoryWork: input => factory.start(input),
    answerFactoryWork: (id, answer) => factory.answer(id, answer),
    removeFactoryWork: id => factory.remove(id),
    factoryFile: (id, path) => factory.file(id, path),
  };
}
