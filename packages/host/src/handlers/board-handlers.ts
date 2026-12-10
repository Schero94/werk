import type {AppContext} from '../app-context';
import {boardService} from '../board/board-service';
import type {Handlers} from '../dispatcher';

type BoardHandlers = Pick<
  Handlers,
  | 'sendToBoard'
  | 'moveBoardCard'
  | 'approveBoardCard'
  | 'removeFromBoard'
  | 'updateBoardConfig'
  | 'enableBoard'
>;

export function boardHandlers(ctx: AppContext): BoardHandlers {
  const s = boardService(ctx);

  return {
    sendToBoard: input => s.sendToBoard(input),
    moveBoardCard: input => s.moveBoardCard(input),
    approveBoardCard: input => s.approveBoardCard(input),
    removeFromBoard: input => s.removeFromBoard(input),
    updateBoardConfig: input => s.updateBoardConfig(input),
    enableBoard: input => s.enableBoard(input),
  };
}
