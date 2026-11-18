import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';
import {factoryOf} from '../factory';
import {questionersOf} from '../factory-questions';
import {responsibilitiesOf} from '../factory-responsibilities';

type FactoryHandlers = Pick<
  Handlers,
  | 'listFactory'
  | 'saveFactory'
  | 'factoryFolder'
  | 'startFactoryWork'
  | 'answerFactoryWork'
  | 'removeFactoryWork'
  | 'factoryFile'
  | 'auditFactoryWork'
  | 'listResponsibilities'
  | 'answerResponsibility'
  | 'deleteResponsibility'
  | 'checkResponsibility'
  | 'simulateResponsibility'
  | 'answerProposal'
  | 'factoryBriefing'
  | 'listQuestioners'
  | 'removeStandingQuestion'
  | 'drillQuestioner'
>;

export function factoryHandlers(ctx: AppContext): FactoryHandlers {
  const factory = factoryOf(ctx);
  const responsibilities = responsibilitiesOf(ctx);
  const questioners = questionersOf(ctx);

  return {
    listFactory: () => factory.view(),
    saveFactory: (projectId, input) => factory.save(projectId, input),
    factoryFolder: projectId => factory.folder(projectId),
    startFactoryWork: input => factory.start(input),
    answerFactoryWork: (id, answer) => factory.answer(id, answer),
    removeFactoryWork: id => factory.remove(id),
    factoryFile: (id, path) => factory.file(id, path),
    auditFactoryWork: (id, good, note) => factory.audit(id, good, note),
    listResponsibilities: () => responsibilities.view(),
    answerResponsibility: (id, answer) => responsibilities.answer(id, answer),
    deleteResponsibility: id => responsibilities.remove(id),
    checkResponsibility: id => responsibilities.check(id),
    simulateResponsibility: (id, input) => responsibilities.simulate(id, input),
    answerProposal: (id, approve) =>
      responsibilities.answerProposal(id, approve),
    factoryBriefing: (projectId, since) =>
      responsibilities.briefing(projectId, since),
    listQuestioners: () => questioners.view(),
    removeStandingQuestion: id => questioners.remove(id),
    drillQuestioner: (projectId, step) => questioners.drill(projectId, step),
  };
}
