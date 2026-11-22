import {describeRule, type PermissionRule} from '@n8n-loop/protocol';
import {useState} from 'react';

import {CodePre} from '@/components/code-block';
import {
  CheckIcon,
  ChevronRightIcon,
  ShieldIcon,
  TerminalIcon,
  XIcon,
} from '@/components/icons';
import {
  ProposalActions,
  ProposalBody,
  ProposalFrame,
  ProposalHeader,
} from '@/components/proposal-card';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {McpLogo} from '@/features/mcp';
import {cn} from '@/lib/utils';

import type {Answer, Item} from './transcript-reducer';

export function ApprovalCard({
  item,
  onAnswer,
}: {
  item: Extract<Item, {kind: 'approval'}>;
  onAnswer: Answer;
}) {
  const [note, setNote] = useState('');
  // Suggested rules as the user edited them, and which ones they ticked.
  const [rules, setRules] = useState<PermissionRule[]>(item.suggest ?? []);
  const [picked, setPicked] = useState<boolean[]>(() => rules.map(() => false));
  const {action} = item;
  const pending = item.status === 'pending';
  // App proposals and questions have their own cards; see ProposalCard and QuestionCard.
  if (action.kind === 'app' || action.kind === 'question') return null;

  const reject = () => onAnswer(item.id, false, note.trim() || undefined);
  const remember = rules.filter((r, i) => picked[i] && ruleText(r).trim());
  const approve = () => onAnswer(item.id, true, undefined, undefined, remember);

  return (
    <ProposalFrame
      settled={!pending}
      className={cn(item.status === 'rejected' && 'opacity-65')}
    >
      <ProposalBody className={cn(!pending && 'py-3')}>
        <ProposalHeader
          icon={
            action.kind === 'exec' ? (
              <TerminalIcon size={12} />
            ) : action.kind === 'mcp' ? (
              <McpLogo server={action.server} size={14} />
            ) : (
              <ShieldIcon size={12} />
            )
          }
          eyebrow={pending ? 'Needs your approval' : undefined}
          title={
            <span
              className={cn(
                'block',
                action.kind === 'mcp' && action.summary
                  ? 'text-pretty'
                  : 'truncate',
              )}
            >
              {action.kind === 'mcp' && action.summary
                ? action.summary
                : action.kind === 'exec'
                  ? action.outsideSandbox
                    ? pending
                      ? 'Run this command outside the sandbox?'
                      : 'Command outside the sandbox'
                    : pending
                      ? 'Run this command?'
                      : 'Command'
                  : action.kind === 'mcp'
                    ? `${pending ? 'Use' : 'Used'} ${action.tool} from ${action.server}${pending ? '?' : ''}`
                    : action.kind === 'external'
                      ? pending
                        ? 'Allow access outside the workspace?'
                        : 'Access outside the workspace'
                      : `${pending ? 'Apply' : 'Change to'} ${action.path}`}
            </span>
          }
          aside={!pending && <Outcome approved={item.status === 'approved'} />}
        />
        {action.kind === 'exec' ? (
          <div className="flex flex-col gap-1.5 text-[12px] text-muted-ink">
            {action.outsideSandbox && (
              <span>
                The sandbox blocked it
                {action.reason ? `: ${action.reason}` : '.'} Outside the sandbox
                it can change any of your files.
              </span>
            )}
            <CodePre className="px-2.5 py-2">{action.command}</CodePre>
          </div>
        ) : action.kind === 'mcp' && action.summary ? (
          // The sentence says what it would do; the request itself stays a click away for whoever wants to check it.
          <details className="group text-[12px] text-muted-ink">
            <summary className="flex w-fit cursor-pointer list-none items-center gap-1 select-none hover:text-ink [&::-webkit-details-marker]:hidden">
              <ChevronRightIcon
                size={12}
                className="transition-transform group-open:rotate-90"
              />
              {action.tool} from {action.server}
            </summary>
            <CodePre className="mt-1.5 max-h-60 overflow-auto px-2.5 py-2">
              {JSON.stringify(action.input, null, 2)}
            </CodePre>
          </details>
        ) : action.kind === 'mcp' ? (
          <CodePre className="max-h-60 overflow-auto px-2.5 py-2">
            {JSON.stringify(action.input, null, 2)}
          </CodePre>
        ) : action.kind === 'external' ? (
          <div className="flex flex-col gap-1.5 text-[12px] text-muted-ink">
            <span>
              The agent wants <code className="font-mono">{action.path}</code>.
              Allowing it lets this thread read and write files in:
            </span>
            <CodePre className="px-2.5 py-2">{action.directory}</CodePre>
          </div>
        ) : (
          <CodePre className="max-h-80 overflow-auto px-2.5 py-2">
            {action.preview.split('\n').map((line, i) => (
              <div
                // Diff lines repeat and never reorder
                key={i}
                className={cn(
                  line.startsWith('+ ') && 'bg-success-soft text-success-ink',
                  line.startsWith('- ') && 'bg-error-soft text-error-ink',
                )}
              >
                {line}
              </div>
            ))}
          </CodePre>
        )}
        {pending && rules.length > 0 && (
          <div className="mt-2 flex flex-col gap-1.5">
            {rules.map((rule, i) => (
              <label
                // Suggestions are fixed for the card's lifetime
                key={i}
                className="flex items-center gap-2 text-[12px] text-muted-ink"
              >
                <input
                  type="checkbox"
                  checked={picked[i]}
                  onChange={e =>
                    setPicked(p =>
                      p.map((v, j) => (j === i ? e.target.checked : v)),
                    )
                  }
                />
                <span className="shrink-0">
                  {rule.match.kind === 'external'
                    ? 'Always allow in this project:'
                    : "Don't ask again:"}
                </span>
                {editable(rule) ? (
                  <Input
                    className="h-6 min-w-0 flex-1 bg-surface font-mono text-[12px]"
                    value={ruleText(rule)}
                    aria-label="Rule"
                    onChange={e => {
                      const text = e.target.value;
                      setRules(rs =>
                        rs.map((r, j) => (j === i ? withText(r, text) : r)),
                      );

                      setPicked(p => p.map((v, j) => (j === i ? true : v)));
                    }}
                  />
                ) : (
                  <span className="truncate">{describeRule(rule)}</span>
                )}
              </label>
            ))}
          </div>
        )}
      </ProposalBody>
      {pending && (
        <ProposalActions
          leading={
            <Input
              className="h-7 min-w-0 flex-1 bg-surface"
              placeholder="Tell the agent what to do instead (optional)"
              value={note}
              onChange={e => setNote(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && reject()}
            />
          }
        >
          <Button variant="outline" size="sm" onClick={reject}>
            Reject
          </Button>
          <Button size="sm" onClick={approve} autoFocus>
            {remember.length > 0 ? 'Always allow' : 'Approve'}
          </Button>
        </ProposalActions>
      )}
    </ProposalFrame>
  );
}

/** Commands and paths can be widened or narrowed before saving, e.g. `pnpm test *` to `pnpm *`. */
const editable = (r: PermissionRule) =>
  r.match.kind === 'exec' ||
  r.match.kind === 'write' ||
  r.match.kind === 'external';

function ruleText(r: PermissionRule): string {
  const m = r.match;

  return m.kind === 'exec'
    ? m.command
    : m.kind === 'write'
      ? m.path
      : m.kind === 'external'
        ? m.directory
        : describeRule(r);
}

function withText(r: PermissionRule, text: string): PermissionRule {
  const m = r.match;
  if (m.kind === 'exec') return {...r, match: {...m, command: text}};
  if (m.kind === 'write') return {...r, match: {...m, path: text}};
  if (m.kind === 'external') return {...r, match: {...m, directory: text}};

  return r;
}

function Outcome({approved}: {approved: boolean}) {
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-medium',
        approved
          ? 'bg-success-soft text-success-ink'
          : 'bg-surface-card text-muted-ink',
      )}
    >
      {approved ? <CheckIcon size={11} /> : <XIcon size={11} />}
      {approved ? 'Approved' : 'Rejected'}
    </span>
  );
}
