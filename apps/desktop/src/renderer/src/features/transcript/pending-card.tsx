import type {ReactElement} from 'react';

import {ApprovalCard} from './approval-card';
import type {PendingItem} from './other-thread';
import {ProposalCard} from './proposal-card';
import {QuestionCard} from './question-card';
import type {Answer} from './transcript-reducer';

/** The transcript's own card for a waiting item, so answering it elsewhere is the same as in its thread. */
export function PendingCard({
  item,
  onAnswer,
}: {
  item: PendingItem;
  onAnswer: Answer;
}): ReactElement {
  return item.action.kind === 'question' ? (
    <QuestionCard item={item} onAnswer={onAnswer} />
  ) : item.action.kind === 'app' ? (
    <ProposalCard item={item} onAnswer={onAnswer} />
  ) : (
    <ApprovalCard item={item} onAnswer={onAnswer} />
  );
}
