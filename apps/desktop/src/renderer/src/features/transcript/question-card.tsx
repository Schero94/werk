import {
  describeAnswer,
  type Question,
  type QuestionAnswer,
} from '@n8n-loop/protocol';
import {
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  SpinnerIcon,
  XIcon,
} from '@/components/icons';
import {Kbd} from '@/components/proposal-card';
import {Button} from '@/components/ui/button';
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

/** The row the keyboard is on, or the pointer is over. */
const CURSOR = 'bg-[color-mix(in_srgb,var(--color-ink)_5%,transparent)]';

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

  // Skipped or dismissed, the questions settle into the same card as answers, each row reading "Skipped".
  if (item.status === 'rejected')
    return <Answered questions={action.questions} title="Not answered" />;

  if (item.status === 'approved') {
    if (action.skipped || !action.answers) {
      const title =
        action.questions.length > 1
          ? 'You skipped all questions'
          : 'You skipped the question';

      return <Answered questions={action.questions} title={title} />;
    }

    return <Answered questions={action.questions} answers={action.answers} />;
  }

  return (
    <Pending item={item} questions={action.questions} onAnswer={onAnswer} />
  );
}

/** How long a picked answer stays in view before the next question opens. */
const ADVANCE_MS = 500;

/** One row of the menu. */
interface Row {
  /**
   * option: one of the question's options. yes, no: a confirm's two answers. own: the "Add …" row made from what's
   * typed into the filter. added: the user's own answer to a pick-any question, once added.
   */
  kind: 'option' | 'yes' | 'no' | 'own' | 'added';
  /** The option or the typed answer itself. */
  value: string;
  label: string;
  description?: string;
  recommended?: boolean;
  selected: boolean;
}

/** A question's rows: its options narrowed by the filter, then the user's own answer, added or to add. */
function rowsOf(q: Question, d: Draft, query: string): Row[] {
  if (q.type === 'confirm')
    return [true, false].map(yes => {
      const label = q.labels?.[yes ? 0 : 1] ?? (yes ? 'Yes' : 'No');

      return {
        kind: yes ? 'yes' : 'no',
        value: label,
        label,
        selected: d.yes === yes,
      };
    });
  if (q.type !== 'choice') return [];

  const typed = query.trim();
  const lower = typed.toLowerCase();
  const options = q.options ?? [];
  const rows: Row[] = options
    .filter(o => o.label.toLowerCase().includes(lower))
    .map(o => ({
      kind: 'option',
      value: o.label,
      label: o.label,
      description: o.description,
      recommended: o.label === q.recommended,
      selected: d.choices.includes(o.label),
    }));

  const added = d.text.trim();

  if (q.multiple && added)
    rows.push({kind: 'added', value: added, label: added, selected: true});

  if (typed && !options.some(o => o.label.toLowerCase() === lower))
    rows.push({
      kind: 'own',
      value: typed,
      label: `Add “${typed}”`,
      selected: false,
    });

  return rows;
}

/** The description below the current row's label, else a quiet tag at its end. */
function rowMeta(row: Row, current: boolean): string {
  if (current && row.description) return row.description;
  if (row.recommended) return 'Recommended';

  return row.kind === 'added' ? 'Your own' : '';
}

/**
 * The questions one at a time, as a small command menu: the question, a field to filter the options or type your own,
 * and tight rows with a round mark for one answer or a checkbox for any. Picking one answer moves on (and sends, after
 * the last); a pick-any question toggles with ↵ and moves on with ⌘↵ or the button. Questions left blank go back as
 * unanswered.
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
  const [cursor, setCursor] = useState(0);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const answers = questions.map((q, i) => toAnswer(q, drafts[i]!));
  const answered = answers.filter(a => a !== null).length;
  const multi = questions.length > 1;
  const last = step === questions.length - 1;
  const q = questions[step]!;
  const d = drafts[step]!;
  const many = q.type === 'choice' && !!q.multiple;

  // Focus the open question's field so typing filters and the arrows move at once, as in a command menu.
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = card.current;
    const field = el?.querySelector<HTMLElement>('input, textarea');
    (field ?? el)?.focus({preventScroll: true});
  }, [step]);

  const go = (i: number) => {
    clearTimeout(timer.current);
    setQuery('');
    setCursor(0);
    setStep(Math.max(0, Math.min(questions.length - 1, i)));
  };

  const update = (i: number, change: Partial<Draft>) =>
    setDrafts(ds => ds.map((x, j) => (j === i ? {...x, ...change} : x)));

  const respond = async (skipped: boolean, given = answers) => {
    if (busy || (!skipped && !given.some(Boolean))) return;
    clearTimeout(timer.current);
    setBusy(true);
    const revised = {
      kind: 'question' as const,
      questions,
      ...(skipped ? {skipped: true} : {answers: given}),
    };

    await onAnswer(item.id, true, undefined, revised).catch(() =>
      setBusy(false),
    );
  };

  const next = () => (last ? void respond(false) : go(step + 1));

  /** Leave the open question blank and move on; after the last, send what was answered, or skip if nothing was. */
  const skipOne = () => {
    const blank = {choices: [], text: '', yes: undefined};
    update(step, blank);
    if (!last) return go(step + 1);

    const answersLeft = answers.map((a, i) => (i === step ? null : a));
    void respond(!answersLeft.some(Boolean), answersLeft);
  };

  /** A single answer was picked: show it for a beat, then move on, sending after the last question. */
  const picked = (change: Partial<Draft>) => {
    update(step, change);
    clearTimeout(timer.current);
    const from = step;
    // The draft above lands on the next render, so the send works from its own copy.
    const given = questions.map((x, i) =>
      toAnswer(x, i === from ? {...drafts[i]!, ...change} : drafts[i]!),
    );

    timer.current = setTimeout(
      () =>
        from === questions.length - 1
          ? void respond(false, given)
          : go(from + 1),
      ADVANCE_MS,
    );
  };

  const choose = (row: Row) => {
    if (row.kind === 'yes' || row.kind === 'no')
      return picked({yes: row.kind === 'yes'});
    if (row.kind === 'added') return update(step, {text: ''});
    setQuery('');
    if (row.kind === 'own')
      return many
        ? update(step, {text: row.value})
        : picked({text: row.value, choices: []});
    if (!many) return picked({choices: [row.value], text: ''});
    update(step, {
      choices: row.selected
        ? d.choices.filter(c => c !== row.value)
        : [...d.choices, row.value],
    });
  };

  const rows = rowsOf(q, d, query);

  const at = Math.min(cursor, Math.max(0, rows.length - 1));
  const count = d.choices.length + (d.text.trim() ? 1 : 0);
  const nextLabel = last ? (multi ? 'Send' : 'Answer') : 'Next';

  const onKeyDown = (e: KeyboardEvent) => {
    if (busy) return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) next();
    else if (e.key === 'ArrowDown' && rows.length)
      setCursor(Math.min(rows.length - 1, at + 1));
    else if (e.key === 'ArrowUp' && rows.length) setCursor(Math.max(0, at - 1));
    else if (e.key === 'Enter' && !e.shiftKey) {
      // In a long text answer, Enter is a new line.
      if (q.type === 'text' && q.multiline) return;
      if (q.type === 'text') next();
      else if (rows[at]) choose(rows[at]);
    } else return;
    e.preventDefault();
  };

  return (
    // role="presentation": it only routes the menu's keys from the field inside, and isn't a control itself.
    // Shrinks to fit when its container caps the height: the question and the footer stay put, the rows scroll.
    <div
      ref={card}
      role="presentation"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="flex min-h-0 flex-col overflow-hidden rounded-(--radius-card) border border-hairline bg-surface shadow-(--shadow-md) outline-none"
    >
      <div className="flex shrink-0 items-baseline gap-2 px-4 pt-3.5 pb-1">
        {step > 0 && (
          <button
            type="button"
            onClick={() => go(step - 1)}
            disabled={busy}
            className="-ml-1 self-center text-muted-soft transition-colors duration-(--duration-fast) hover:text-ink"
            aria-label="Previous question"
          >
            <ChevronLeftIcon size={13} />
          </button>
        )}
        <h3 className="min-w-0 flex-1 type-body text-pretty whitespace-pre-wrap text-ink">
          {q.prompt}
          {many && (
            <span className="ml-2 type-small text-muted-soft">Pick any</span>
          )}
        </h3>
        {multi && (
          <span className="shrink-0 type-small text-muted-soft tabular-nums">
            {step + 1} / {questions.length}
          </span>
        )}
      </div>

      <QuestionInput
        question={q}
        value={q.type === 'text' ? d.text : query}
        disabled={busy}
        onChange={value => {
          if (q.type === 'text') update(step, {text: value});
          else {
            setQuery(value);
            setCursor(0);
          }
        }}
      />

      {rows.length > 0 && (
        <fieldset
          disabled={busy}
          className="flex min-h-0 min-w-0 flex-col overflow-y-auto p-1.5"
        >
          <legend className="sr-only">{q.prompt}</legend>
          {rows.map((row, n) => (
            <MenuRow
              key={`${row.kind}:${row.value}`}
              row={row}
              round={!many}
              current={n === at}
              onHover={() => setCursor(n)}
              onPick={() => choose(row)}
            />
          ))}
        </fieldset>
      )}

      <div className="flex h-10 shrink-0 items-center gap-3 border-t border-hairline-soft bg-surface-soft pr-2 pl-4 type-caption text-muted-soft">
        <Hints question={q} nextLabel={nextLabel} />
        <span className="ml-auto flex items-center gap-2.5">
          {many && (
            <span className="tabular-nums">
              {count ? `${count} picked` : 'None picked'}
            </span>
          )}
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-ink"
            onClick={skipOne}
            disabled={busy}
          >
            Skip
          </Button>
          {/* Picking one answer moves on by itself, so only pick-any and typed answers need the button, and the
              last of several questions, to send what was answered after going back. */}
          {(many || q.type === 'text' || (last && multi)) && (
            <Button
              size="xs"
              // Same light fill as a ticked checkbox, so finishing reads as part of picking.
              className="bg-ink text-canvas hover:bg-ink/85"
              onClick={next}
              disabled={busy || (last && answered === 0)}
            >
              {busy && <SpinnerIcon size={12} />}
              {nextLabel}
              {!last && <ChevronRightIcon size={12} />}
            </Button>
          )}
        </span>
      </div>
    </div>
  );
}

/** The line under the question: a filter that also takes your own answer, or the answer field of a text question. */
function QuestionInput({
  question: q,
  value,
  disabled,
  onChange,
}: {
  question: Question;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  if (q.type === 'confirm') return null;
  const line =
    'mx-4 shrink-0 border-b border-hairline-soft bg-transparent type-small text-ink outline-none placeholder:text-muted-soft';

  if (q.type === 'choice')
    return (
      <input
        value={value}
        disabled={disabled}
        aria-label="Filter the answers, or type your own"
        placeholder="Filter, or type your own…"
        onChange={e => onChange(e.target.value)}
        className={cn(line, 'h-9')}
      />
    );

  const props = {
    value,
    disabled,
    'aria-label': q.prompt,
    placeholder: q.placeholder ?? 'Type your answer…',
  };

  return q.multiline ? (
    <textarea
      {...props}
      onChange={e => onChange(e.target.value)}
      className={cn(line, 'mb-2 min-h-20 resize-none py-2')}
    />
  ) : (
    <input
      {...props}
      onChange={e => onChange(e.target.value)}
      className={cn(line, 'mb-2 h-9')}
    />
  );
}

/** One tight row, with the current option's full description wrapped below its label. */
function MenuRow({
  row,
  round,
  current,
  onHover,
  onPick,
}: {
  row: Row;
  round: boolean;
  current: boolean;
  onHover: () => void;
  onPick: () => void;
}) {
  const own = row.kind === 'own';

  return (
    <button
      type="button"
      aria-pressed={own ? undefined : row.selected}
      title={row.description}
      onMouseMove={onHover}
      onClick={onPick}
      className={cn(
        'flex min-h-8 min-w-0 shrink-0 items-start gap-2.5 rounded-(--radius-control) px-2.5 py-1.5 text-left type-small outline-none',
        current && CURSOR,
      )}
    >
      <span className="flex h-lh shrink-0 items-center">
        <Mark selected={row.selected} round={round} dashed={own} />
      </span>
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5">
        <span
          className={cn(
            'min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere',
            own ? 'text-muted-ink' : 'text-ink',
          )}
        >
          {row.label}
        </span>
        <span
          className={cn(
            'text-muted-soft',
            current && row.description
              ? 'mt-0.5 w-full whitespace-pre-wrap wrap-anywhere'
              : 'ml-auto shrink-0',
          )}
        >
          {rowMeta(row, current)}
        </span>
      </span>
    </button>
  );
}

/** The keys that work on the open question, in the footer. */
function Hints({
  question: q,
  nextLabel,
}: {
  question: Question;
  nextLabel: string;
}) {
  if (q.type === 'text')
    return <Hint keys={q.multiline ? '⌘↵' : '↵'} label={nextLabel} />;
  if (q.type === 'choice' && q.multiple)
    return (
      <>
        <Hint keys="↵" label="Toggle" />
        <Hint keys="⌘↵" label={nextLabel} />
      </>
    );

  return (
    <>
      <Hint keys="↑↓" label="Move" />
      <Hint keys="↵" label="Pick" />
    </>
  );
}

/** A key and what it does, in the footer. */
function Hint({keys, label}: {keys: string; label: string}) {
  return (
    <span className="flex items-center gap-1">
      <Kbd>{keys}</Kbd> {label}
    </span>
  );
}

/** An option's mark on the left of its row: round for one answer, a checkbox for any, filled once picked. */
export function Mark({
  selected,
  round,
  dashed,
}: {
  selected: boolean;
  round: boolean;
  dashed?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-3.5 shrink-0 items-center justify-center border transition-colors duration-(--duration-fast)',
        round ? 'rounded-full' : 'rounded-[4px]',
        selected ? 'border-ink bg-ink text-canvas' : 'border-muted-soft/60',
        dashed && 'border-dashed',
      )}
    >
      {selected && <CheckIcon size={9} />}
    </span>
  );
}

/**
 * Answered questions stay a card, settled and read-only: "Answered" with the same filled mark a picked answer gets,
 * then a row per question, the prompt quiet and the answer at the end of the line. A row that doesn't fit expands.
 */
function Answered({
  questions,
  answers,
  title,
}: {
  questions: Question[];
  /** None when the whole set was skipped: the header says so, with a crossed mark, and every row reads "Skipped". */
  answers?: (QuestionAnswer | null)[];
  title?: string;
}) {
  const given = questions.map((q, i) =>
    answers ? describeAnswer(q, answers[i]) : null,
  );

  const count = given.filter(Boolean).length;

  return (
    // The same card as the form, so the question settles in place; no shadow, as nothing waits on the user.
    <div className="flex flex-col rounded-(--radius-card) border border-hairline bg-surface">
      <div className="flex items-baseline gap-3 px-4 pt-3.5 pb-1">
        <span className="flex min-w-0 flex-1 items-center gap-2 type-body text-ink">
          {answers ? (
            <Mark selected round />
          ) : (
            <span
              aria-hidden
              className="flex size-3.5 shrink-0 items-center justify-center rounded-full border border-muted-soft/60 text-muted-soft"
            >
              <XIcon size={8} />
            </span>
          )}
          {title ?? 'Answered'}
        </span>
        {answers && questions.length > 1 && (
          <span className="shrink-0 type-small text-muted-soft tabular-nums">
            {count} of {questions.length}
          </span>
        )}
      </div>
      <ol className="flex flex-col p-1.5">
        {questions.map((q, i) => (
          <AnsweredRow
            // The questions never change
            key={i}
            prompt={q.prompt}
            answer={given[i]?.trim() || null}
          />
        ))}
      </ol>
    </div>
  );
}

/**
 * One answered question in one line: prompt, then answer. When either is cut off, or the answer runs over several
 * lines, the row toggles open to show the whole prompt and the whole answer under it.
 */
function AnsweredRow({
  prompt,
  answer,
}: {
  prompt: string;
  answer: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const promptRef = useRef<HTMLSpanElement>(null);
  const answerRef = useRef<HTMLSpanElement>(null);
  const expandable = overflows || !!answer?.includes('\n');

  // Measured only while closed: open, nothing is cut off, and the row must stay closable.
  // The spans remount when the row turns into a button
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
            answer ? 'text-ink' : 'text-muted-soft',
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
    'flex min-h-8 w-full min-w-0 gap-3 px-2.5 py-1.5 text-left',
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
            'group/answer rounded-(--radius-control) outline-none transition-colors duration-(--duration-fast) focus-visible:bg-surface-soft',
            // Open, the prompt and answer read as one block, so the prompt alone doesn't get a tint.
            !open && 'hover:bg-surface-soft',
          )}
        >
          {line}
        </button>
      ) : (
        <div className={row}>{line}</div>
      )}
      {open && (
        <div className="px-2.5 pb-2">
          <div className="type-small whitespace-pre-wrap wrap-break-word text-ink">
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
