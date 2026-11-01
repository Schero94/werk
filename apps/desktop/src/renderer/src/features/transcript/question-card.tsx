import {
  describeAnswer,
  describeQuestions,
  type Question,
  type QuestionAnswer,
} from '@rokura/protocol';
import {
  type KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PencilIcon,
  SparkIcon,
  SpinnerIcon,
  XIcon,
} from '@/components/icons';
import {
  Kbd,
  ProposalActions,
  ProposalFrame,
  ProposalNote,
} from '@/components/proposal-card';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {cn} from '@/lib/utils';

import type {ApprovalItem} from './group-items';
import type {Answer} from './transcript-reducer';

/** What the user has filled in for one question so far. */
interface Draft {
  choices: string[];
  text: string;
  yes?: boolean;
}

const initialDraft = (q: Question): Draft => ({
  choices: [],
  text: q.type === 'text' ? (q.default ?? '') : '',
});

function toAnswer(q: Question, d: Draft): QuestionAnswer | null {
  if (q.type === 'confirm') return d.yes === undefined ? null : {yes: d.yes};
  if (q.type === 'text') return d.text.trim() ? {text: d.text} : null;
  const text = d.text.trim();
  if (d.choices.length === 0 && !text) return null;
  return {
    ...(d.choices.length ? {choices: d.choices} : {}),
    ...(text ? {text} : {}),
  };
}

/** The tint of a picked option, and of an answer once given. */
const PICKED =
  'bg-[color-mix(in_srgb,var(--color-attention)_14%,var(--color-surface))]';
const PICKED_HOVER =
  'hover:bg-[color-mix(in_srgb,var(--color-attention)_20%,var(--color-surface))]';

/** Questions the agent asked: a form while waiting, then the answers given, left in place. */
export function QuestionCard({
  item,
  onAnswer,
}: {
  item: ApprovalItem;
  onAnswer: Answer;
}) {
  const {action} = item;
  if (action.kind !== 'question') return null;
  if (item.status === 'rejected') {
    return (
      <ProposalNote icon={<XIcon size={12} />}>
        Not answered: {describeQuestions(action.questions)}
      </ProposalNote>
    );
  }
  if (item.status === 'approved') {
    if (action.skipped || !action.answers) {
      return (
        <ProposalNote icon={<XIcon size={12} />}>
          Skipped: {describeQuestions(action.questions)}
        </ProposalNote>
      );
    }
    return <Answered questions={action.questions} answers={action.answers} />;
  }
  return (
    <Pending item={item} questions={action.questions} onAnswer={onAnswer} />
  );
}

/** How long a picked answer stays in view before the next question opens. */
const ADVANCE_MS = 220;

/**
 * The questions one at a time: a progress bar and the open question on top, the others as one-line rows under it,
 * answered ones showing their answer. Picking a single answer (or Enter in a one-line field) moves on; any row or
 * progress segment reopens its question. Questions left blank go back as unanswered, so Send works once at least one
 * has an answer.
 */
function Pending({
  item,
  questions,
  onAnswer,
}: {
  item: ApprovalItem;
  questions: Question[];
  onAnswer: Answer;
}) {
  const [drafts, setDrafts] = useState<Draft[]>(() =>
    questions.map(initialDraft),
  );
  const [step, setStep] = useState(0);
  // How far the user has got, so rows they passed without answering read "Skipped" rather than not yet seen.
  const [reached, setReached] = useState(0);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const answers = questions.map((q, i) => toAnswer(q, drafts[i]!));
  const answered = answers.filter(a => a !== null).length;
  const multi = questions.length > 1;
  const last = step === questions.length - 1;
  const q = questions[step]!;
  const pickable =
    q.type === 'confirm'
      ? 2
      : q.type === 'choice'
        ? (q.options?.length ?? 0)
        : 0;

  const go = (i: number) => {
    clearTimeout(timer.current);
    const to = Math.max(0, Math.min(questions.length - 1, i));
    setStep(to);
    setReached(r => Math.max(r, to));
  };
  const update = (i: number, change: Partial<Draft>) =>
    setDrafts(ds => ds.map((d, j) => (j === i ? {...d, ...change} : d)));
  const respond = async (skipped: boolean) => {
    if (busy || (!skipped && answered === 0)) return;
    clearTimeout(timer.current);
    setBusy(true);
    const revised = {
      kind: 'question' as const,
      questions,
      ...(skipped ? {skipped: true} : {answers}),
    };
    await onAnswer(item.id, true, undefined, revised).catch(() =>
      setBusy(false),
    );
  };
  const next = () => (last ? void respond(false) : go(step + 1));
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void respond(false);
    }
  };

  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- catches ⌘↵ from the fields inside
    <div onKeyDown={onKeyDown}>
      <ProposalFrame>
        {/* Where you are, then the question. The progress bar stands in for a number tile. */}
        <div className="flex flex-col gap-2.5 px-5 pt-4">
          <div className="flex items-center gap-3">
            <span className="type-caption font-medium text-muted-ink [--text-caption-size:11px]">
              {multi
                ? `Question ${step + 1} of ${questions.length}`
                : 'A question for you'}
              {q.type === 'choice' && q.multiple && ' · Pick any'}
            </span>
            {multi && (
              // Mouse shortcut only: the rows below are the keyboard and screen reader way to jump.
              <div className="ml-auto flex items-center gap-1" aria-hidden>
                {questions.map((_, i) => (
                  <button
                    // oxlint-disable-next-line react/no-array-index-key -- the questions never change
                    key={i}
                    type="button"
                    tabIndex={-1}
                    disabled={busy}
                    onClick={() => go(i)}
                    className={cn(
                      'h-1.5 rounded-full transition-all duration-(--duration-base) ease-(--ease-out)',
                      i === step
                        ? 'w-5 bg-attention'
                        : answers[i]
                          ? 'w-2.5 bg-ink'
                          : 'w-2.5 bg-[color-mix(in_srgb,var(--color-ink)_14%,transparent)]',
                    )}
                  />
                ))}
              </div>
            )}
          </div>
          <h3 className="type-body-strong text-[15px] leading-snug whitespace-pre-wrap text-ink">
            {q.prompt}
          </h3>
        </div>

        <div className="px-3 pt-2 pb-3">
          <QuestionField
            key={step}
            question={q}
            draft={drafts[step]!}
            disabled={busy}
            onChange={change => update(step, change)}
            onPicked={() => {
              if (last) return;
              clearTimeout(timer.current);
              const from = step;
              timer.current = setTimeout(() => go(from + 1), ADVANCE_MS);
            }}
            onSubmit={next}
          />
        </div>

        {multi && (
          <div className="flex flex-col border-t border-hairline-soft px-3 py-2">
            {questions.map((other, i) =>
              i === step ? null : (
                <QuestionRow
                  // oxlint-disable-next-line react/no-array-index-key -- the questions never change
                  key={i}
                  number={i + 1}
                  prompt={other.prompt}
                  answer={describeAnswer(other, answers[i])}
                  passed={i <= reached}
                  disabled={busy}
                  onOpen={() => go(i)}
                />
              ),
            )}
          </div>
        )}

        <ProposalActions
          leading={
            <div className="flex items-center gap-3">
              {multi && step > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => go(step - 1)}
                  disabled={busy}
                >
                  <ChevronLeftIcon size={13} />
                  Back
                </Button>
              )}
              <span className="flex items-center gap-1.5 pl-1 type-caption text-muted-ink [--text-caption-size:11px]">
                {pickable > 1 && pickable <= 9 && (
                  <>
                    <Kbd>1</Kbd>–<Kbd>{pickable}</Kbd>
                    <span className="mr-1.5">to pick</span>
                  </>
                )}
                <Kbd>⌘</Kbd>
                <Kbd>↵</Kbd>
                <span>to send</span>
              </span>
            </div>
          }
        >
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-ink"
            onClick={() => void respond(true)}
            disabled={busy}
          >
            {multi ? 'Skip all' : 'Skip'}
          </Button>
          {last ? (
            <Button
              size="sm"
              onClick={() => void respond(false)}
              disabled={busy || answered === 0}
            >
              {busy && <SpinnerIcon size={13} />}
              {!multi
                ? 'Answer'
                : answered === 0
                  ? 'Send answers'
                  : `Send ${answered} ${answered === 1 ? 'answer' : 'answers'}`}
            </Button>
          ) : (
            <Button
              size="sm"
              variant={answers[step] ? 'default' : 'outline'}
              onClick={next}
              disabled={busy}
            >
              {answers[step] ? 'Next' : 'Skip'}
              <ChevronRightIcon size={13} />
            </Button>
          )}
        </ProposalActions>
      </ProposalFrame>
    </div>
  );
}

/** A question that isn't open, in one line: its prompt, and the answer given or "Skipped" once the user passed it. */
function QuestionRow({
  number,
  prompt,
  answer,
  passed,
  disabled,
  onOpen,
}: {
  number: number;
  prompt: string;
  answer: string | null;
  passed: boolean;
  disabled: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={disabled}
      aria-label={`Question ${number}: ${prompt}${answer ? `. Answered: ${answer}` : passed ? '. Skipped' : ''}`}
      className="group/q flex min-w-0 items-center gap-3 rounded-(--radius-control) px-2 py-1.5 text-left outline-none transition-colors duration-(--duration-fast) hover:bg-surface-soft focus-visible:bg-surface-soft"
    >
      <StatusMarker number={number} answered={!!answer} />
      <span
        className={cn(
          'min-w-0 flex-1 truncate type-small',
          answer || passed ? 'text-muted-ink' : 'text-muted-soft',
        )}
      >
        {prompt}
      </span>
      {answer ? (
        <span className="max-w-[40%] shrink-0 truncate type-small font-medium text-ink">
          {answer}
        </span>
      ) : passed ? (
        <span className="shrink-0 type-small text-muted-soft">Skipped</span>
      ) : (
        <ChevronRightIcon
          size={12}
          className="shrink-0 text-muted-soft opacity-0 transition-opacity duration-(--duration-fast) group-hover/q:opacity-100 group-focus-visible/q:opacity-100"
        />
      )}
    </button>
  );
}

/** A question's state in a list: a filled check once answered, its number in a ring while not. */
function StatusMarker({number, answered}: {number: number; answered: boolean}) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex size-[18px] shrink-0 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums',
        answered
          ? 'bg-ink text-canvas'
          : 'border border-[color-mix(in_srgb,var(--color-ink)_18%,transparent)] text-muted-ink',
      )}
    >
      {answered ? <CheckIcon size={10} /> : number}
    </span>
  );
}

/** Whether a key press came from somewhere the user types. */
const fromTextField = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement;
  return (
    t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable
  );
};

function QuestionField({
  question: q,
  draft,
  disabled,
  onChange,
  onPicked,
  onSubmit,
}: {
  question: Question;
  draft: Draft;
  disabled: boolean;
  onChange: (change: Partial<Draft>) => void;
  /** A single answer was picked, so the card can move on to the next question. */
  onPicked: () => void;
  onSubmit: () => void;
}) {
  const submitOnEnter = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      onSubmit();
    }
  };

  // Choices and yes/no share one list of rows, picked by click or by number key.
  const rows: {
    label: string;
    description?: string;
    recommended?: boolean;
    selected: boolean;
    pick: () => void;
  }[] =
    q.type === 'choice'
      ? (q.options ?? []).map(o => {
          const selected = draft.choices.includes(o.label);
          return {
            label: o.label,
            description: o.description,
            recommended: o.label === q.recommended,
            selected,
            pick: () => {
              if (q.multiple) {
                onChange({
                  choices: selected
                    ? draft.choices.filter(c => c !== o.label)
                    : [...draft.choices, o.label],
                });
              } else {
                onChange({choices: [o.label], text: ''});
                onPicked();
              }
            },
          };
        })
      : q.type === 'confirm'
        ? [true, false].map(yes => ({
            label: q.labels ? q.labels[yes ? 0 : 1] : yes ? 'Yes' : 'No',
            selected: draft.yes === yes,
            pick: () => {
              onChange({yes});
              onPicked();
            },
          }))
        : [];
  // Each option's marker shows its number key, up to 9.
  const numbered = rows.length > 1 && rows.length <= 9;

  const pickByNumber = (e: KeyboardEvent) => {
    if (
      !numbered ||
      disabled ||
      fromTextField(e) ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey
    )
      return;
    const n = Number(e.key);
    if (Number.isInteger(n) && n >= 1 && n <= rows.length) {
      e.preventDefault();
      rows[n - 1]!.pick();
    }
  };

  const typed = q.type === 'choice' && draft.text.trim().length > 0;
  const otherId = useId();
  const field = useRef<HTMLFieldSetElement>(null);
  // Focus the question itself when it opens, not its first option: number keys pick straight away and Tab moves into
  // the options, but no option shows the keyboard focus mark before the user has moved to it.
  useEffect(() => {
    if (rows.length) field.current?.focus({preventScroll: true});
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- focus once, when the question opens
  }, []);

  return (
    // tabIndex -1: focused from code so number keys work, never a Tab stop.
    <fieldset
      ref={field}
      tabIndex={-1}
      onKeyDown={pickByNumber}
      className="min-w-0 outline-none"
      disabled={disabled}
    >
      <legend className="sr-only">{q.prompt}</legend>

      {q.type === 'confirm' && (
        // Yes or no reads better as two buttons side by side than as a two-row list.
        <div className="flex gap-2 px-2">
          {rows.map((row, i) => (
            <button
              key={row.label}
              type="button"
              aria-pressed={row.selected}
              onClick={row.pick}
              className={cn(
                'group/row flex min-w-0 flex-1 items-center gap-2.5 rounded-(--radius-control) border px-3 py-2.5 text-left type-small font-medium text-ink outline-none transition-colors duration-(--duration-fast) focus-visible:shadow-[inset_2px_0_0_var(--color-ink)]',
                row.selected
                  ? cn(
                      'border-[color-mix(in_srgb,var(--color-attention)_70%,var(--color-hairline))]',
                      PICKED,
                    )
                  : 'border-hairline hover:bg-surface-soft focus-visible:bg-surface-soft',
              )}
            >
              <Mark number={i + 1} selected={row.selected} round />
              <span className="min-w-0 truncate">{row.label}</span>
            </button>
          ))}
        </div>
      )}

      {q.type === 'choice' && (
        // No box of its own: the card already frames it, and each row's hover and selected tint show its extent.
        <div className="flex flex-col gap-1">
          {rows.map((row, i) => (
            <button
              key={row.label}
              type="button"
              aria-pressed={row.selected}
              onClick={row.pick}
              className={cn(
                'group/row flex w-full items-start gap-3 rounded-(--radius-control) px-2 py-2 text-left outline-none transition-colors duration-(--duration-fast) hover:bg-surface-soft focus-visible:bg-surface-soft focus-visible:shadow-[inset_2px_0_0_var(--color-ink)]',
                row.selected && cn(PICKED, PICKED_HOVER),
              )}
            >
              <Mark
                number={numbered ? i + 1 : undefined}
                selected={row.selected}
                round={!q.multiple}
              />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 pt-px">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 type-small font-medium text-ink">
                  {row.label}
                  {row.recommended && (
                    <span className="inline-flex h-[18px] items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--color-attention)_22%,var(--color-surface))] px-1.5 text-[10.5px] font-medium text-ink">
                      <SparkIcon size={9} />
                      Recommended
                    </span>
                  )}
                </span>
                {row.description && (
                  <span className="type-caption leading-snug text-muted-ink">
                    {row.description}
                  </span>
                )}
              </span>
            </button>
          ))}
          <label
            htmlFor={otherId}
            className={cn(
              'flex cursor-text items-center gap-3 rounded-(--radius-control) px-2 py-1.5 transition-colors duration-(--duration-fast) focus-within:bg-surface-soft hover:bg-surface-soft',
              typed && PICKED,
            )}
          >
            <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-[5px] border border-dashed border-[color-mix(in_srgb,var(--color-ink)_25%,transparent)] text-muted-ink">
              <PencilIcon size={10} />
            </span>
            <span className="sr-only">Your own answer</span>
            <Input
              id={otherId}
              value={draft.text}
              placeholder={
                q.multiple ? 'Anything else? Type it here…' : 'Something else…'
              }
              onChange={e =>
                onChange(
                  q.multiple
                    ? {text: e.target.value}
                    : {text: e.target.value, choices: []},
                )
              }
              onKeyDown={submitOnEnter}
              className="h-6 rounded-none border-0 bg-transparent px-0 py-0 type-small shadow-none focus-visible:ring-0 dark:bg-transparent"
            />
          </label>
        </div>
      )}

      {q.type === 'text' && (
        <div className="px-2">
          {q.multiline ? (
            <Textarea
              value={draft.text}
              placeholder={q.placeholder ?? 'Type your answer…'}
              onChange={e => onChange({text: e.target.value})}
              autoFocus
              className="min-h-24 bg-surface"
            />
          ) : (
            <Input
              value={draft.text}
              placeholder={q.placeholder ?? 'Type your answer…'}
              onChange={e => onChange({text: e.target.value})}
              onKeyDown={submitOnEnter}
              autoFocus
              className="h-9 bg-surface"
            />
          )}
        </div>
      )}
    </fieldset>
  );
}

/**
 * An option's marker, which doubles as its shortcut: a key with its number (round for one answer, square for any),
 * filled with a check once picked.
 */
function Mark({
  number,
  selected,
  round,
}: {
  number?: number;
  selected: boolean;
  round: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex size-5 shrink-0 items-center justify-center border text-[10.5px] font-semibold tabular-nums transition-colors duration-(--duration-fast)',
        round ? 'rounded-full' : 'rounded-[5px]',
        selected
          ? 'border-ink bg-ink text-canvas'
          : 'border-[color-mix(in_srgb,var(--color-ink)_20%,transparent)] bg-surface text-muted-ink group-hover/row:border-[color-mix(in_srgb,var(--color-ink)_45%,transparent)] group-hover/row:text-ink',
      )}
    >
      {selected ? <CheckIcon size={10} /> : number}
    </span>
  );
}

/**
 * Answered questions stay a card, settled and compact: one summary line, then a row per question with the same
 * markers as the form's rows and the answer at the end of the line. A row that doesn't fit expands to show it all.
 */
function Answered({
  questions,
  answers,
}: {
  questions: Question[];
  answers: (QuestionAnswer | null)[];
}) {
  const given = questions.map((q, i) => describeAnswer(q, answers[i]));
  const count = given.filter(Boolean).length;
  return (
    <ProposalFrame settled>
      {/* Lined up with the row markers below. */}
      <div className="px-4 pt-3 pb-1 type-caption font-medium text-muted-ink [--text-caption-size:11px]">
        {questions.length === 1
          ? 'You answered a question'
          : `You answered ${count} of ${questions.length} questions`}
      </div>
      <ol className="flex flex-col px-2 pb-2">
        {questions.map((q, i) => (
          <AnsweredRow
            // oxlint-disable-next-line react/no-array-index-key -- the questions never change
            key={i}
            number={i + 1}
            prompt={q.prompt}
            answer={given[i]?.trim() || null}
          />
        ))}
      </ol>
    </ProposalFrame>
  );
}

/**
 * One answered question in one line: prompt, then answer. When either is cut off, or the answer runs over several
 * lines, the row toggles open to show the whole prompt and the whole answer under it.
 */
function AnsweredRow({
  number,
  prompt,
  answer,
}: {
  number: number;
  prompt: string;
  answer: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const promptRef = useRef<HTMLSpanElement>(null);
  const answerRef = useRef<HTMLSpanElement>(null);
  const expandable = overflows || !!answer?.includes('\n');

  // Measured only while closed: open, nothing is cut off, and the row must stay closable.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- the spans remount when the row turns into a button
  useLayoutEffect(() => {
    if (open) return;
    const els = [promptRef.current, answerRef.current].filter(
      (el): el is HTMLSpanElement => !!el,
    );
    const check = () =>
      setOverflows(els.some(el => el.scrollWidth > el.clientWidth));
    check();
    const observer = new ResizeObserver(check);
    for (const el of els) observer.observe(el);
    return () => observer.disconnect();
  }, [open, expandable]);

  const line = (
    <>
      <StatusMarker number={number} answered={!!answer} />
      <span
        ref={promptRef}
        className={cn(
          'min-w-0 flex-1 type-small text-muted-ink',
          open ? 'whitespace-pre-wrap' : 'truncate',
        )}
      >
        {prompt}
      </span>
      {!open && (
        <span
          ref={answerRef}
          className={cn(
            'max-w-[45%] shrink-0 truncate text-right type-small',
            answer ? 'font-medium text-ink' : 'text-muted-soft',
          )}
        >
          {answer ? (
            <>
              <span className="sr-only">You answered: </span>
              {answer}
            </>
          ) : (
            'Skipped'
          )}
        </span>
      )}
      {expandable && (
        <ChevronRightIcon
          size={12}
          className={cn(
            'shrink-0 text-muted-soft transition-[rotate,opacity] duration-(--duration-fast) ease-(--ease-out)',
            open
              ? 'ml-auto rotate-90 opacity-100'
              : 'opacity-0 group-hover/answer:opacity-100 group-focus-visible/answer:opacity-100',
          )}
        />
      )}
    </>
  );
  const row = cn(
    'flex w-full min-w-0 gap-3 px-2 py-1.5 text-left',
    open ? 'items-start' : 'items-center',
  );

  return (
    <li className="flex flex-col">
      {expandable ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(o => !o)}
          className={cn(
            row,
            'group/answer rounded-(--radius-control) outline-none transition-colors duration-(--duration-fast) hover:bg-surface-soft focus-visible:bg-surface-soft',
          )}
        >
          {line}
        </button>
      ) : (
        <div className={row}>{line}</div>
      )}
      {open && (
        // Indented to line up with the prompt, past the marker.
        <div className="pr-2 pb-1.5 pl-[38px]">
          <div className="rounded-(--radius-control) bg-surface-soft px-2.5 py-1.5 type-small whitespace-pre-wrap wrap-break-word text-ink">
            {answer ? (
              <>
                <span className="sr-only">You answered: </span>
                {answer}
              </>
            ) : (
              <span className="text-muted-soft">Skipped</span>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
