import {CheckCircle2Icon, MessageSquareIcon, XIcon} from 'lucide-react';

import {type Answer, type Item, QuestionCard} from '@/features/transcript';

type ApprovalItem = Extract<Item, {kind: 'approval'}>;

/** What the agent needs from the user right now, judged from the thread's transcript. */
export type AgentAsk =
  | {kind: 'question'; questions: ApprovalItem[]}
  | {kind: 'approval'; count: number}
  | {kind: 'done'; id: string};

/**
 * What a browser tab should put in front of the user: questions the agent is stopped on, other approvals it waits
 * for (answered in the chat), or that its turn finished. Null while it works or has nothing to report.
 */
export function agentAsk(
  items: readonly Item[],
  running: boolean,
): AgentAsk | null {
  const pending = items.filter(
    (i): i is ApprovalItem => i.kind === 'approval' && i.status === 'pending',
  );

  const questions = pending.filter(i => i.action.kind === 'question');
  if (questions.length > 0) return {kind: 'question', questions};
  if (pending.length > 0) return {kind: 'approval', count: pending.length};

  if (running) return null;
  // The latest turn: everything after the last message the user sent.
  const start = items.findLastIndex(i => i.kind === 'user');
  const turn = start < 0 ? [] : items.slice(start + 1);
  const end = turn.findLast(i => i.kind === 'turn-end');

  return end && turn.some(usedBrowser) ? {kind: 'done', id: end.id} : null;
}

/** The agent is working and has used the browser in this turn, so the chat offers a way into its page. */
export function browsingNow(items: readonly Item[], running: boolean): boolean {
  if (!running) return false;
  const start = items.findLastIndex(i => i.kind === 'user');

  return start >= 0 && items.slice(start + 1).some(usedBrowser);
}

/** A browser tool call, made directly or through call_tool from the deferred browser namespace. */
function usedBrowser(item: Item): boolean {
  if (item.kind !== 'tool') return false;
  if (item.tool.startsWith('browser_')) return true;
  const input = item.input as {namespace?: unknown} | null;

  return item.tool === 'call_tool' && input?.namespace === 'browser';
}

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
