import {CheckCircle2Icon, MessageSquareIcon, XIcon} from 'lucide-react';

import {type Answer, QuestionCard} from '@/features/transcript';

import type {AgentAsk} from './agent-ask';

const NOTE =
  'flex items-center gap-2 rounded-[10px] bg-surface px-3 py-2 shadow-(--shadow-md) ring-1 ring-hairline-soft';

const LINK =
  'shrink-0 cursor-pointer type-caption text-muted-ink hover:text-ink';

/**
 * Sits under the browser's page: the agent's questions, to answer without leaving the page, or a one-line note that
 * it's waiting on an approval or done with the browser.
 */
export function AgentPanel({
  ask,
  onAnswer,
  onOpenChat,
  onDismiss,
}: {
  ask: AgentAsk;
  onAnswer: Answer;
  onOpenChat: () => void;
  onDismiss: () => void;
}) {
  if (ask.kind === 'question')
    return (
      <section
        aria-label="The agent's questions"
        className="flex max-h-[45%] min-h-0 shrink-0 flex-col gap-3"
      >
        {ask.questions.map(item => (
          <QuestionCard key={item.id} item={item} onAnswer={onAnswer} />
        ))}
      </section>
    );

  return (
    <div role="status" className={NOTE}>
      {ask.kind === 'done' ? (
        <CheckCircle2Icon size={14} className="shrink-0 text-success-ink" />
      ) : (
        <MessageSquareIcon size={14} className="shrink-0 text-attention-ink" />
      )}
      <span className="min-w-0 flex-1 truncate type-small text-ink">
        {ask.kind === 'done'
          ? 'The agent is done with the browser'
          : 'The agent is waiting for your approval in the chat'}
      </span>
      <button type="button" onClick={onOpenChat} className={LINK}>
        Open chat
      </button>
      {ask.kind === 'done' && (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          className={LINK}
        >
          <XIcon size={14} />
        </button>
      )}
    </div>
  );
}
