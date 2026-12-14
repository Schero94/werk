import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';

type TodoHandlers = Pick<
  Handlers,
  | 'todosSnapshot'
  | 'todosSync'
  | 'todosCreate'
  | 'todosUpdate'
  | 'todosDelete'
  | 'todosRunInLoop'
  | 'todosReply'
  | 'todosMoveThread'
  | 'todosUnlinkThread'
  | 'todosPostComment'
  | 'todosUpdateSource'
>;

function requireTodos(ctx: AppContext): void {
  if (!ctx.settings.featureFlag('todos')) {
    throw new Error(
      'Tasks is turned off. Enable it in Settings → Feature flags.',
    );
  }
}

export function todoHandlers(ctx: AppContext): TodoHandlers {
  return {
    todosSnapshot: () => {
      requireTodos(ctx);

      return ctx.todos.snapshot();
    },
    todosSync: source => {
      requireTodos(ctx);

      return ctx.todos.sync(source);
    },
    todosCreate: input => {
      requireTodos(ctx);

      return ctx.todos.create(input);
    },
    todosUpdate: input => {
      requireTodos(ctx);

      return ctx.todos.update(input);
    },
    todosDelete: id => {
      requireTodos(ctx);

      return ctx.todos.delete(id);
    },
    todosRunInLoop: (id, projectId, forceNew) => {
      requireTodos(ctx);

      return ctx.todos.runInLoop(id, projectId, forceNew);
    },
    todosReply: (id, text) => {
      requireTodos(ctx);

      return ctx.todos.reply(id, text);
    },
    todosMoveThread: (id, targetProjectId) => {
      requireTodos(ctx);

      return ctx.todos.moveThread(id, targetProjectId);
    },
    todosUnlinkThread: id => {
      requireTodos(ctx);

      return ctx.todos.unlinkThread(id);
    },
    todosPostComment: (id, body) => {
      requireTodos(ctx);

      return ctx.todos.postComment(id, body);
    },
    todosUpdateSource: input => {
      requireTodos(ctx);

      return ctx.todos.updateSource(input);
    },
  };
}
