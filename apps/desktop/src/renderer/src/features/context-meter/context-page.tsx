import {CALL_TOOL, FIND_TOOLS, type StepUsage} from '@rokura/protocol';
import type {
  ContextMessage,
  MemoryCall,
  ModelPricing,
  ThreadContext,
} from '@shared/types';
import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from 'react';

import {CodeBlock, CodePre, languageFor} from '@/components/code-block';
import {InfoHint} from '@/components/info-hint';
import {
  Page,
  PageBody,
  PageDescription,
  PageHeader,
  PageTitle,
} from '@/components/page';
import {Tabs, TabsContent, TabsList, TabsTrigger} from '@/components/ui/tabs';
import {McpLogo} from '@/features/mcp';
import {CommandTerminal} from '@/features/terminal';
import {
  commandInput,
  EditDiff,
  editStrings,
  FileExcerpt,
  multiEditStrings,
} from '@/features/transcript';
import {type Cost, stepCost, usd} from '@/lib/cost';
import {cn} from '@/lib/utils';

import {
  type Activity,
  activityOf,
  type Block,
  parseBlock,
  splitResult,
} from './context-model';
import {type MemoryView, type TurnMemory, turnMemory} from './memory-model';
import {
  MEMORY_COLOR,
  ObservationsBlock,
  ObserverCard,
  ResumeBanner,
} from './memory-view';
import {
  approx,
  Collapsible,
  compact,
  json,
  Pill,
  tokens,
  useOpened,
} from './parts';
import {noteTopic, ReminderView, ToldPanel} from './told-panel';
import {ToolsPanel} from './tools-panel';
import {type Step, type Turn, turnsOf} from './use-thread-context';

type Part = Exclude<ContextMessage['content'], string>[number];

/** Character counts measured once per context, so each step's sizes are a subtraction instead of re-serializing. */
interface Sizes {
  system: number;
  tools: number;
  /** `before[i]` is the characters of messages 0..i-1. */
  before: number[];
}

function measure(context: ThreadContext): Sizes {
  const before = [0];
  for (const m of context.messages) {
    before.push(
      before.at(-1)! +
        (typeof m.content === 'string'
          ? m.content.length
          : json(m.content).length),
    );
  }
  return {
    system: context.system.length,
    tools: json(context.tools).length,
    before,
  };
}

const SizesContext = createContext<Sizes>({system: 0, tools: 0, before: [0]});

type Tab = 'steps' | 'context' | 'tools';

/** Everything the model saw for the selected turn: each model call, what Rokura told it, and the tools it had. */
export function ContextPage({
  context,
  error,
  turn,
  usageIndex,
  onSelectTurn,
}: {
  context: ThreadContext | null;
  error: string | null;
  turn: Turn | undefined;
  /** Index of the selected turn in `context.usage`. */
  usageIndex: number;
  /** Selects another turn, e.g. from the tool timeline. */
  onSelectTurn?: (turn: number) => void;
}) {
  const [tab, setTab] = useState<Tab>('steps');
  const sizes = useMemo(() => (context ? measure(context) : null), [context]);
  const usage = context?.usage[usageIndex];
  const inputs = useMemo(
    () => (context ? callInputs(context.messages) : new Map<string, unknown>()),
    [context],
  );
  const turns = useMemo(
    () => (context ? turnsOf(context.messages) : []),
    [context],
  );
  const activity = useMemo(
    () => (context ? activityOf(context.messages, turns) : []),
    [context, turns],
  );
  const turnIndex = turn ? turns.findIndex(t => t.user === turn.user) : -1;
  const memory = useMemo<TurnMemory>(() => {
    if (!context || !turn) return {previousTokens: 0};
    const end = turns[turnIndex + 1]?.user ?? context.messages.length;
    return turnMemory(context.messages, turn, end);
  }, [context, turn, turns, turnIndex]);

  return (
    <Page wide>
      <PageBody>
        <PageHeader>
          <PageTitle>Context</PageTitle>
          <PageDescription>
            What the model was sent for this message: each step's conversation,
            what Roku told it, and the tools it had.
          </PageDescription>
        </PageHeader>

        {error ? (
          <p className="type-small text-error-ink">{error}</p>
        ) : !context ? (
          <p className="type-small text-muted-ink">Loading…</p>
        ) : !turn ? (
          <p className="type-small text-muted-ink">No messages yet.</p>
        ) : (
          <CallInputs.Provider value={inputs}>
            <SizesContext.Provider value={sizes!}>
              <div className="flex min-w-0 flex-col gap-4">
                <TurnCost context={context} turnIndex={usageIndex} />
                <Tabs value={tab} onValueChange={v => setTab(v as Tab)}>
                  <TabsList variant="line">
                    <TabsTrigger value="steps">
                      Steps · {turn.steps.length}
                    </TabsTrigger>
                    <TabsTrigger value="context">What Roku told it</TabsTrigger>
                    <TabsTrigger value="tools">Tools</TabsTrigger>
                  </TabsList>
                  <TabsContent value="steps" className="pt-2">
                    <div className="flex flex-col gap-3">
                      {memory.view?.startedHere && (
                        <ResumeBanner
                          view={memory.view}
                          replacedTokens={tokens(
                            sizes!.before[memory.view.resume.from]!,
                          )}
                        />
                      )}
                      <PrefixLine context={context} onOpen={setTab} />
                      {turn.steps.length === 0 && (
                        <p className="type-small text-muted-ink">
                          The agent hasn't answered this message yet.
                        </p>
                      )}
                      {turn.steps.map((step, i) => (
                        <StepView
                          key={step.reply}
                          number={i + 1}
                          step={step}
                          previous={turn.steps[i - 1]}
                          turnStart={turn.user}
                          context={context}
                          usage={usage?.[i] ?? null}
                          memory={memory.view}
                        />
                      ))}
                      {memory.observed && (
                        <ObserverCard
                          observation={memory.observed}
                          previousTokens={memory.previousTokens}
                          pricing={memoryPricing(
                            context,
                            memory.observed.model,
                          )}
                        />
                      )}
                    </div>
                  </TabsContent>
                  <TabsContent value="context" className="pt-2">
                    <ToldPanel
                      context={context}
                      activity={activity}
                      turn={turnIndex}
                      onSelectTurn={onSelectTurn}
                    />
                  </TabsContent>
                  <TabsContent value="tools" className="pt-2">
                    <ToolsPanel
                      context={context}
                      activity={activity}
                      turn={turnIndex}
                      onSelectTurn={onSelectTurn}
                    />
                  </TabsContent>
                </Tabs>
              </div>
            </SizesContext.Provider>
          </CallInputs.Provider>
        )}
      </PageBody>
    </Page>
  );
}

/** What starts every request, in one line, since it's the same for every step: details are on the other tabs. */
function PrefixLine({
  context,
  onOpen,
}: {
  context: ThreadContext;
  onOpen: (tab: Tab) => void;
}) {
  const chars = useContext(SizesContext);
  const link =
    'cursor-pointer text-ink underline decoration-hairline underline-offset-2 hover:decoration-ink';
  return (
    <p className="m-0 flex flex-wrap items-center gap-x-1.5 type-caption text-muted-ink">
      <span className={cn('size-2 rounded-[2px]', BAR[0].color)} />
      Every step starts with the same
      <button type="button" className={link} onClick={() => onOpen('context')}>
        system prompt
      </button>
      ({approx(chars.system)}) and
      <button type="button" className={link} onClick={() => onOpen('tools')}>
        {context.tools.length} tools
      </button>
      ({approx(chars.tools)}), so they're shown once, on their own tabs.
    </p>
  );
}

const BAR = [
  {key: 'system', label: 'System prompt', color: 'bg-[#8d8d8d]'},
  {key: 'tools', label: 'Tools', color: 'bg-[#7a4ea3]'},
  {key: 'memory', label: 'Observations', color: MEMORY_COLOR},
  {key: 'history', label: 'Earlier messages', color: 'bg-[#cbb6ff]'},
  {key: 'fresh', label: 'New in this step', color: 'bg-[#3d86d9]'},
] as const;

/** The deferred tool a call_tool call ran, as "namespace › tool". */
function deferredName(
  input: unknown,
): {namespace: string; tool: string} | null {
  const o = input as {namespace?: unknown; tool?: unknown} | undefined;
  if (typeof o?.namespace !== 'string' || typeof o.tool !== 'string')
    return null;
  return {namespace: o.namespace, tool: o.tool.replace(/^mcp__.+?__/, '')};
}

/** A call as the summary names it: deferred calls by the tool they ran. */
function callLabel(part: Part): string {
  if (part.toolName === CALL_TOOL) {
    const d = deferredName(part.input);
    if (d) return `${d.namespace} › ${d.tool}`;
  }
  if (part.toolName === FIND_TOOLS) return 'looked up tools';
  return String(part.toolName);
}

/** What's notable in a step's new messages: blocks Rokura added, and results saved to a file. */
function notable(messages: readonly ContextMessage[]) {
  let context = false;
  let reminders = 0;
  let spilled = 0;
  for (const m of messages) {
    if (typeof m.content === 'string') {
      if (parseBlock(m.content)?.kind === 'context') context = true;
      continue;
    }
    for (const p of m.content) {
      if (p.type === 'text') {
        const b = parseBlock(String(p.text ?? ''));
        if (b?.kind === 'context') context = true;
        else if (b) reminders++;
      } else if (p.type === 'tool-result') {
        const text = resultText(p.output);
        if (splitResult(text).block) reminders++;
        if (SPILLED.test(text)) spilled++;
      }
    }
  }
  return {context, reminders, spilled};
}

/** The note a large output ends with when it was saved to a file. */
const SPILLED = /All of it is saved at \S+: page through it/;

function StepView({
  number,
  step,
  previous,
  turnStart,
  context,
  usage,
  memory,
}: {
  number: number;
  step: Step;
  /** The reply of the step before this one in the turn, if any. */
  previous: Step | undefined;
  /** Index of the user message that started the turn. */
  turnStart: number;
  context: ThreadContext;
  usage: StepUsage | null;
  /** The observations the conversation started with, in place of the messages before `memory.resume.from`. */
  memory: MemoryView | undefined;
}) {
  const reply = context.messages[step.reply];
  // What this call added on top of the one before: the user message for the first step, tool results after that.
  const freshFrom = previous ? previous.reply + 1 : turnStart;
  // After a resume, the model saw observations, then the messages from where the resume started.
  const historyFrom = memory?.resume.from ?? 0;
  const history = context.messages.slice(historyFrom, freshFrom);
  const fresh = context.messages.slice(freshFrom, step.reply);
  const chars = useContext(SizesContext);
  const [opened, onToggle] = useOpened();
  const marks = useMemo(() => notable(fresh), [fresh]);

  const sizes = {
    system: tokens(chars.system),
    tools: tokens(chars.tools),
    memory: memory?.observation.tokens ?? 0,
    history: tokens(chars.before[freshFrom]! - chars.before[historyFrom]!),
    fresh: tokens(chars.before[step.reply]! - chars.before[freshFrom]!),
  };
  const total =
    sizes.system + sizes.tools + sizes.memory + sizes.history + sizes.fresh;
  const calls =
    reply && typeof reply.content !== 'string'
      ? reply.content.filter(p => p.type === 'tool-call')
      : [];

  return (
    <details
      className="group rounded-[12px] border border-hairline bg-surface"
      onToggle={onToggle}
    >
      <summary className="flex cursor-pointer list-none flex-col gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <div className="flex items-baseline justify-between gap-3">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="text-muted-ink transition-transform group-open:rotate-90">
              ›
            </span>
            <span className="type-body-strong text-ink">Step {number}</span>
            <span className="truncate type-caption text-muted-ink">
              {calls.length
                ? `called ${calls.map(callLabel).join(', ')}`
                : 'answered'}
            </span>
            {memory && <Pill tone="green">observations</Pill>}
            {marks.context && <Pill tone="blue">context block</Pill>}
            {marks.reminders > 0 && (
              <Pill tone="blue">
                {marks.reminders === 1
                  ? 'reminder'
                  : `${marks.reminders} reminders`}
              </Pill>
            )}
            {marks.spilled > 0 && <Pill tone="amber">saved to file</Pill>}
          </span>
          <span className="flex shrink-0 items-baseline gap-2 type-caption text-muted-ink tabular-nums">
            {usage && <CacheBadge usage={usage} />}
            {usage && context.pricing && (
              <span>{usd(stepCost(usage, context.pricing).total)} ·</span>
            )}
            {usage
              ? `${usage.inputTokens.toLocaleString()} in · ${usage.outputTokens.toLocaleString()} out`
              : `~${compact(total)} tokens`}
          </span>
        </div>
        <div
          className="flex h-1.5 gap-px overflow-hidden rounded-(--radius-pill) bg-surface-card"
          aria-hidden
        >
          {BAR.map(b =>
            sizes[b.key] > 0 ? (
              <div
                key={b.key}
                className={cn('h-full min-w-0.5', b.color)}
                style={{width: `${(sizes[b.key] / Math.max(total, 1)) * 100}%`}}
                title={`${b.label}: ~${compact(sizes[b.key])}`}
              />
            ) : null,
          )}
        </div>
      </summary>

      {opened && (
        <div className="flex flex-col gap-2 border-hairline-soft border-t p-4">
          {memory && (
            <ObservationsBlock
              observation={memory.observation}
              replaced={historyFrom}
            />
          )}
          {history.length > 0 && (
            <Collapsible
              color={BAR[3].color}
              title={
                previous
                  ? 'Same as the previous step'
                  : memory
                    ? 'Since the observations'
                    : 'Earlier conversation'
              }
              meta={`${history.length} messages · ~${compact(sizes.history)}`}
            >
              <Messages messages={history} />
            </Collapsible>
          )}
          <Collapsible
            open
            color={BAR[4].color}
            title={previous ? 'New: tool results' : 'New: your message'}
            meta={`${fresh.length} · ~${compact(sizes.fresh)}`}
          >
            <Messages messages={fresh} />
          </Collapsible>
          {reply && (
            <Collapsible open title="Model response">
              <MessageView message={reply} />
            </Collapsible>
          )}
        </div>
      )}
    </details>
  );
}

function Messages({messages}: {messages: ContextMessage[]}) {
  return (
    <div className="flex flex-col gap-2">
      {messages.map((m, i) => (
        // oxlint-disable-next-line react/no-array-index-key -- messages have no ids and never reorder
        <MessageView key={i} message={m} />
      ))}
    </div>
  );
}

/** Tool call inputs by call id, so a tool result can say what it was for (e.g. the file it read). */
const CallInputs = createContext<Map<string, unknown>>(new Map());

function callInputs(messages: ContextMessage[]): Map<string, unknown> {
  const map = new Map<string, unknown>();
  for (const m of messages) {
    if (typeof m.content === 'string') continue;
    for (const p of m.content)
      if (p.type === 'tool-call') map.set(String(p.toolCallId), p.input);
  }
  return map;
}

/** The most telling argument of a call in one line, e.g. a path or command; else the arguments compactly. */
function argSummary(input: unknown): string {
  if (!input || typeof input !== 'object')
    return input === undefined ? '' : String(input);
  const o = input as Record<string, unknown>;
  for (const key of [
    'path',
    'command',
    'pattern',
    'query',
    'name',
    'id',
    'url',
  ]) {
    if (typeof o[key] === 'string' && o[key]) return o[key] as string;
  }
  if (Array.isArray(o.tools)) return o.tools.join(', ');
  const text = JSON.stringify(input);
  return text === '{}' ? '' : text;
}

function resultText(output: unknown): string {
  const o = output as {value?: unknown; reason?: unknown} | undefined;
  if (o && typeof o.value === 'string') return o.value;
  if (o && typeof o.reason === 'string') return o.reason;
  return json(output);
}

function MessageView({message}: {message: ContextMessage}) {
  const parts: Part[] =
    typeof message.content === 'string'
      ? [{type: 'text', text: message.content}]
      : message.content;
  const shown = parts.filter(
    p =>
      !(
        (p.type === 'text' || p.type === 'reasoning') &&
        !String(p.text ?? '').trim()
      ),
  );
  return (
    <div className="flex flex-col gap-1">
      {shown.map((part, i) => (
        // oxlint-disable-next-line react/no-array-index-key -- parts have no ids and never reorder
        <PartView key={i} role={message.role} part={part} />
      ))}
    </div>
  );
}

/** One line that opens to show the full content. */
function Row({
  icon,
  title,
  detail,
  meta,
  badge,
  children,
}: {
  icon: ReactNode;
  title: ReactNode;
  detail?: string;
  meta?: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  const [opened, onToggle] = useOpened();
  return (
    <details onToggle={onToggle} className="group/r rounded-(--radius-xs)">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-(--radius-xs) px-1.5 py-1 type-small hover:bg-surface-soft [&::-webkit-details-marker]:hidden">
        <span className="flex w-3 shrink-0 justify-center text-muted-ink">
          {icon}
        </span>
        <span className="shrink-0 text-ink">{title}</span>
        {badge}
        {detail && (
          <span className="min-w-0 truncate font-mono type-caption text-muted-ink">
            {detail}
          </span>
        )}
        {meta && (
          <span className="ml-auto shrink-0 type-caption text-muted-soft tabular-nums">
            {meta}
          </span>
        )}
      </summary>
      {opened && <div className="py-1.5 pl-6">{children}</div>}
    </details>
  );
}

/** A context block or reminder Rokura put in a message, apart from what the user typed. */
function BlockRow({block}: {block: Block}) {
  if (block.kind === 'reminder') {
    const reminder = {
      kind: 'reminder',
      block,
      onResult: false,
      turn: 0,
      step: 0,
      message: 0,
    } as Extract<Activity, {kind: 'reminder'}>;
    return (
      <Row
        icon="◆"
        title="Reminder"
        badge={<Pill tone="blue">from Roku</Pill>}
        detail={[
          ...block.sections.map(s => s.title),
          ...block.notes.map(noteTopic),
        ].join(' · ')}
        meta={approx(block.chars)}
      >
        <ReminderView reminder={reminder} />
      </Row>
    );
  }
  return (
    <Row
      icon="◆"
      title="Context"
      badge={<Pill tone="blue">from Roku</Pill>}
      detail={block.sections.map(s => s.title).join(' · ')}
      meta={approx(block.chars)}
    >
      <div className="flex flex-col gap-1.5">
        {block.sections.map(s => (
          <Collapsible
            key={s.title}
            title={s.title}
            meta={approx(s.body.length)}
          >
            <pre className="m-0 type-caption whitespace-pre-wrap text-body">
              {s.body}
            </pre>
          </Collapsible>
        ))}
      </div>
    </Row>
  );
}

/** A call's title: deferred calls show the tool they ran, with its server's logo. */
function CallTitle({tool, input}: {tool: string; input: unknown}) {
  const d = tool === CALL_TOOL ? deferredName(input) : null;
  if (d) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <McpLogo server={d.namespace} size={12} />
        {d.namespace} › {d.tool}
      </span>
    );
  }
  return <>{tool === FIND_TOOLS ? 'Looked up tools' : tool}</>;
}

function PartView({role, part}: {role: ContextMessage['role']; part: Part}) {
  const inputs = useContext(CallInputs);
  switch (part.type) {
    case 'text':
    case 'reasoning': {
      const text = String(part.text ?? '');
      const block = part.type === 'text' ? parseBlock(text) : null;
      if (block) return <BlockRow block={block} />;
      const who =
        part.type === 'reasoning'
          ? 'Thinking'
          : role === 'user'
            ? 'You'
            : role === 'assistant'
              ? 'Agent'
              : role;
      return (
        <Row
          icon={role === 'user' ? '›' : '✦'}
          title={who}
          detail={text.replace(/\s+/g, ' ').slice(0, 200)}
        >
          <p className="m-0 type-small whitespace-pre-wrap text-body">{text}</p>
        </Row>
      );
    }
    case 'tool-call': {
      const tool = String(part.toolName);
      const d = tool === CALL_TOOL ? deferredName(part.input) : null;
      const input = d
        ? (part.input as {arguments?: unknown}).arguments
        : part.input;
      return (
        <Row
          icon="→"
          title={<CallTitle tool={tool} input={part.input} />}
          badge={d ? <Pill>deferred</Pill> : undefined}
          detail={argSummary(input)}
        >
          <ToolBody
            tool={d?.tool ?? tool}
            input={input}
            output=""
            fallback={json(part.input)}
          />
        </Row>
      );
    }
    case 'tool-result': {
      const tool = String(part.toolName);
      const callInput = inputs.get(String(part.toolCallId));
      const d = tool === CALL_TOOL ? deferredName(callInput) : null;
      const input = d
        ? (callInput as {arguments?: unknown}).arguments
        : callInput;
      const {text, block} = splitResult(resultText(part.output));
      const lines = text.split('\n').length;
      return (
        <>
          <Row
            icon="←"
            title={<CallTitle tool={tool} input={callInput} />}
            badge={
              SPILLED.test(text) ? (
                <Pill tone="amber">saved to file</Pill>
              ) : undefined
            }
            detail={argSummary(input)}
            meta={`${lines} ${lines === 1 ? 'line' : 'lines'} · ~${compact(tokens(text.length))}`}
          >
            <ToolBody
              tool={d?.tool ?? tool}
              input={input}
              output={text}
              fallback={text}
            />
          </Row>
          {block && <BlockRow block={block} />}
        </>
      );
    }
    default:
      return (
        <Row icon="·" title={part.type}>
          <CodePre>{json(part)}</CodePre>
        </Row>
      );
  }
}

/** A tool's content the way the transcript shows it: edits as a diff, reads and writes as highlighted code. */
function ToolBody({
  tool,
  input,
  output,
  fallback,
}: {
  tool: string;
  input: unknown;
  output: string;
  fallback: string;
}) {
  const edit = tool === 'edit_file' ? editStrings(input) : null;
  if (edit) return <EditDiff path={argSummary(input)} input={edit} />;
  const edits = tool === 'multi_edit' ? multiEditStrings(input) : [];
  if (edits.length > 0)
    return <EditDiff path={argSummary(input)} input={edits} />;
  if (tool === 'read_file' && output)
    return <FileExcerpt output={output} path={argSummary(input)} />;
  const command = tool === 'run_command' ? commandInput(input) : null;
  if (command)
    return <CommandTerminal {...command} output={output} running={false} />;
  const o = input as {path?: unknown; content?: unknown} | undefined;
  if (tool === 'write_file' && typeof o?.content === 'string') {
    return (
      <div>
        <CodeBlock
          code={o.content}
          language={languageFor(String(o.path ?? ''))}
          startingLineNumber={1}
        />
        {output && (
          <p className="mt-1.5 type-caption text-muted-ink">{output}</p>
        )}
      </div>
    );
  }
  return <CodePre>{fallback}</CodePre>;
}

function cachedShare(u: StepUsage): number {
  return u.inputTokens > 0
    ? Math.round((u.cacheReadTokens / u.inputTokens) * 100)
    : 0;
}

/** A quiet label for the step: reads get a soft green, a first write gets a soft amber, nothing otherwise. */
function CacheBadge({usage}: {usage: StepUsage}) {
  const pct = cachedShare(usage);
  if (pct > 0) {
    return (
      <span className="rounded-(--radius-pill) bg-success-soft px-1.5 py-px font-medium text-success-ink">
        {pct}% from cache
      </span>
    );
  }
  if (usage.cacheWriteTokens > 0) {
    return (
      <span className="rounded-(--radius-pill) bg-warning-soft px-1.5 py-px font-medium text-warning-ink">
        written to cache
      </span>
    );
  }
  return null;
}

/** Per-million rates without trailing zeros, e.g. $0.5 or $15. */
function rate(n: number): string {
  return `$${Number(n.toFixed(4))}`;
}

const COST = [
  {key: 'input', label: 'Input', color: 'bg-[#c9c4bb]'},
  {key: 'cacheRead', label: 'Cache reads', color: 'bg-[#3c8f55]'},
  {key: 'cacheWrite', label: 'Cache writes', color: 'bg-[#d98a3d]'},
  {key: 'output', label: 'Output', color: 'bg-[#3d86d9]'},
] as const;

/** The model's list prices, shown on hover. */
function Rates({pricing}: {pricing: ModelPricing}) {
  const rows = [
    ['Input', pricing.input],
    ['Cache reads', pricing.cacheRead],
    ['Cache writes', pricing.cacheWrite],
    ['Output', pricing.output],
  ] as const;
  return (
    <div className="flex flex-col gap-1 py-0.5">
      <span className="font-medium">{pricing.modelName} · per 1M tokens</span>
      <div className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 tabular-nums">
        {rows.map(([label, value]) => (
          <span key={label} className="contents">
            <span className="opacity-70">{label}</span>
            <span className="text-right">
              {value === undefined ? 'not listed' : rate(value)}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** The prices memory calls on `model` are charged at: its own, or the thread's when they ran on the thread's model. */
function memoryPricing(
  context: ThreadContext,
  model: string | undefined,
): ModelPricing | null {
  return (model ? context.memoryPricing[model] : context.pricing) ?? null;
}

function agentCosts(
  usage: (StepUsage | null)[],
  pricing: ModelPricing,
): Cost[] {
  return usage
    .filter((u): u is StepUsage => u !== null)
    .map(u => stepCost(u, pricing));
}

/** What memory calls cost; those on models without listed prices are left out. */
function memoryCosts(calls: MemoryCall[], context: ThreadContext): Cost[] {
  return calls.flatMap(c => {
    const pricing = memoryPricing(context, c.model);
    return pricing ? [stepCost(c.step, pricing)] : [];
  });
}

function sumCosts(costs: Cost[]) {
  const parts = Object.fromEntries(
    COST.map(c => [c.key, costs.reduce((n, x) => n + x[c.key], 0)]),
  ) as Record<(typeof COST)[number]['key'], number>;
  return {
    calls: costs.length,
    parts,
    total: costs.reduce((n, c) => n + c.total, 0),
    estimated: costs.some(c => c.estimated),
  };
}

const ESTIMATE_NOTE =
  "Estimate: cache prices aren't listed, so cached tokens are counted at the input rate";

function Figure({
  label,
  value,
  strong,
  note,
}: {
  label: string;
  value: ReturnType<typeof sumCosts>;
  strong?: boolean;
  /** A quiet line under the amount, e.g. how much of it was memory. */
  note?: string;
}) {
  return (
    <div
      className="flex flex-col gap-0.5"
      title={value.estimated ? ESTIMATE_NOTE : undefined}
    >
      <span className="type-caption text-muted-ink">{label}</span>
      <span
        className={cn(
          'tabular-nums',
          strong ? 'type-body-strong text-ink' : 'type-body text-body',
        )}
      >
        {value.estimated ? '~' : ''}
        {usd(value.total)}
      </span>
      {note && (
        <span className="type-caption text-muted-soft tabular-nums">
          {note}
        </span>
      )}
    </div>
  );
}

/** Share of input tokens read from the prompt cache, over the given calls. */
function cacheRate(usage: (StepUsage | null)[]): number | null {
  const known = usage.filter((u): u is StepUsage => u !== null);
  const input = known.reduce((n, u) => n + u.inputTokens, 0);
  return input > 0
    ? known.reduce((n, u) => n + u.cacheReadTokens, 0) / input
    : null;
}

/** Observational memory's calls in the cost rows; apart from the token colours, which it isn't one of. */
const MEMORY_COST_COLOR = 'bg-[#8a6fd1]';

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

type CostParts = ReturnType<typeof sumCosts>['parts'];

/** A thin bar split by kind of token. */
function PartsBar({parts, total}: {parts: CostParts; total: number}) {
  return (
    <div
      className="flex h-1 gap-px overflow-hidden rounded-(--radius-pill) bg-surface-card opacity-70"
      aria-hidden
    >
      {COST.filter(c => parts[c.key] > 0).map(c => (
        <div
          key={c.key}
          className={cn('h-full min-w-0.5', c.color)}
          style={{
            width: `${(parts[c.key] / Math.max(total, Number.EPSILON)) * 100}%`,
          }}
        />
      ))}
    </div>
  );
}

function PartsLegend({parts}: {parts: CostParts}) {
  return (
    <div className="flex flex-wrap gap-x-3 type-caption text-muted-ink tabular-nums">
      {COST.filter(c => parts[c.key] > 0).map(c => (
        <span key={c.key} className="inline-flex items-center gap-1.5">
          <span className={cn('size-1.5 rounded-full opacity-70', c.color)} />
          {c.label} {usd(parts[c.key])}
        </span>
      ))}
    </div>
  );
}

/** One labelled row of the message's cost, its bar as wide as its share of `of`. */
function CostRow({
  label,
  value,
  of,
  title,
  children,
}: {
  label: string;
  value: ReturnType<typeof sumCosts>;
  of: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <div
      className="grid grid-cols-[150px_1fr_72px] items-center gap-3 type-caption"
      title={title}
    >
      <span className="truncate text-muted-ink">{label}</span>
      <div className="flex">
        <div
          style={{
            width: `${(value.total / Math.max(of, Number.EPSILON)) * 100}%`,
          }}
        >
          {children}
        </div>
      </div>
      <span
        className="text-right text-body tabular-nums"
        title={value.estimated ? ESTIMATE_NOTE : undefined}
      >
        {value.estimated ? '~' : ''}
        {usd(value.total)}
      </span>
    </div>
  );
}

/** What this message cost, what the thread had cost by the end of it, and the thread's total so far. */
export function TurnCost({
  context,
  turnIndex,
}: {
  context: ThreadContext;
  /** Index of the selected turn in `context.usage`. */
  turnIndex: number;
}) {
  const {usage: threadUsage, memory: threadMemory, pricing} = context;
  const turnUsage = threadUsage[turnIndex] ?? [];
  if (!turnUsage.some(u => u !== null)) {
    return (
      <p className="type-caption text-muted-ink">
        Cost isn't available for this message; usage is recorded for messages
        sent from now on.
      </p>
    );
  }
  if (!pricing) {
    return (
      <p className="type-caption text-muted-ink">
        Cost isn't available: the catalog has no prices for this model.
      </p>
    );
  }
  // Each figure counts the agent's calls and observational memory's, which may run on another model.
  const costs = (turns: [number, number?]) => [
    ...agentCosts(threadUsage.slice(...turns).flat(), pricing),
    ...memoryCosts(threadMemory.slice(...turns).flat(), context),
  ];
  const message = sumCosts(costs([turnIndex, turnIndex + 1]));
  const upTo = sumCosts(costs([0, turnIndex + 1]));
  const thread = sumCosts(costs([0]));
  const agent = sumCosts(agentCosts(turnUsage, pricing));
  const memory = sumCosts(memoryCosts(threadMemory[turnIndex] ?? [], context));
  const upToMemory = sumCosts(
    memoryCosts(threadMemory.slice(0, turnIndex + 1).flat(), context),
  );
  const threadMemoryCost = sumCosts(memoryCosts(threadMemory.flat(), context));
  // Memory note under a running total, when memory has cost anything by then.
  const memoryNote = (m: typeof memory) =>
    m.calls > 0 ? `${usd(m.total)} memory` : undefined;
  const isLast = turnIndex >= threadUsage.length - 1;
  const cached = cacheRate(turnUsage);
  return (
    <section className="flex flex-col gap-3 rounded-[12px] border border-hairline bg-surface px-4 py-3">
      <div className="flex items-center gap-1">
        <span className="type-body-strong text-ink">Cost</span>
        <InfoHint size={13}>
          <Rates pricing={pricing} />
        </InfoHint>
      </div>
      <div className="grid grid-cols-4 gap-4">
        <Figure label="This message" value={message} strong />
        {/* On the latest message, the running total is the thread total, so skip the repeat. */}
        {!isLast && (
          <Figure
            label="Thread up to here"
            value={upTo}
            note={memoryNote(upToMemory)}
          />
        )}
        <Figure
          label="Thread total"
          value={thread}
          note={memoryNote(threadMemoryCost)}
        />
        {cached !== null && (
          <div
            className="flex flex-col gap-0.5"
            title="Share of this message's input tokens read from the prompt cache"
          >
            <span className="type-caption text-muted-ink">From cache</span>
            <span className="type-body text-body tabular-nums">
              {Math.round(cached * 100)}%
            </span>
          </div>
        )}
      </div>
      {threadMemoryCost.calls > 0 ? (
        // The agent's calls and observational memory's, on one scale, so their share of the message reads at a glance.
        <div className="flex flex-col gap-2">
          <CostRow
            label={`Agent · ${plural(agent.calls, 'call')}`}
            value={agent}
            of={message.total}
            title="The agent's own model calls for this message"
          >
            <PartsBar parts={agent.parts} total={agent.total} />
          </CostRow>
          <CostRow
            label={
              memory.calls > 0
                ? `Memory · ${plural(memory.calls, 'observation')}`
                : 'Memory · none for this message'
            }
            value={memory}
            of={message.total}
            title="The Observer and Reflector condensing the thread into observations, on a separate model call"
          >
            {memory.calls > 0 && (
              <div
                className={cn(
                  'h-1 min-w-0.5 rounded-(--radius-pill) opacity-70',
                  MEMORY_COST_COLOR,
                )}
              />
            )}
          </CostRow>
          <div className="pl-[162px]">
            <PartsLegend parts={agent.parts} />
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <PartsBar parts={agent.parts} total={agent.total} />
          <PartsLegend parts={agent.parts} />
        </div>
      )}
    </section>
  );
}
