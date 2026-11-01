import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FileTextIcon,
  GitCompareIcon,
  Maximize2Icon,
  MessageSquareIcon,
  PresentationIcon,
  SendIcon,
  ShieldCheckIcon,
} from 'lucide-react';
import {type ReactNode, useCallback, useEffect, useState} from 'react';
import {siLinear, siNotion} from 'simple-icons';

import {Logo} from '@/components/logo';
import {cn} from '@/lib/utils';

import {Mark, ServiceRolodex} from './service-rolodex';

interface Slide {
  eyebrow: string;
  title: string;
  body: string;
  art: ReactNode;
}

/** The slide panel's texture: a fine grey dot grid that fades in from the bottom, leaving the top plain. */
const DOTS_STYLE = {
  background:
    'radial-gradient(circle, rgb(0 0 0 / 0.16) 0.8px, transparent 1.1px) 0 0 / 7px 7px',
  maskImage:
    'linear-gradient(to top, #000 0%, rgb(0 0 0 / 0.6) 25%, transparent 60%)',
};

/** A small app window: a title strip, then the content. A second sheet peeks out behind it for depth. */
function Window({
  title,
  icon,
  children,
  className,
}: {
  title: string;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className="relative w-full max-w-[400px]">
      <div className="absolute inset-x-6 -bottom-3 top-3 rounded-(--radius-lg) bg-surface/60 ring-1 ring-hairline-soft" />
      <div className="relative overflow-hidden rounded-(--radius-lg) bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.04),0_16px_40px_-12px_rgb(0_0_0/0.18)] ring-1 ring-hairline-soft">
        <div className="flex items-center gap-2 border-b border-hairline-soft px-3.5 py-2 type-caption text-muted-ink">
          {icon}
          <span className="truncate">{title}</span>
        </div>
        <div className={cn('p-4', className)}>{children}</div>
      </div>
    </div>
  );
}

/** Slack's mark, inline: simple-icons no longer ships it. */
const SlackMark = () => (
  <svg viewBox="0 0 122.8 122.8" width={14} height={14} aria-hidden="true">
    <path
      fill="#e01e5a"
      d="M25.8 77.6c0 7.1-5.8 12.9-12.9 12.9S0 84.7 0 77.6s5.8-12.9 12.9-12.9h12.9v12.9zm6.5 0c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9v32.3c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9V77.6z"
    />
    <path
      fill="#36c5f0"
      d="M45.2 25.8c-7.1 0-12.9-5.8-12.9-12.9S38.1 0 45.2 0s12.9 5.8 12.9 12.9v12.9H45.2zm0 6.5c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H12.9C5.8 58.1 0 52.3 0 45.2s5.8-12.9 12.9-12.9h32.3z"
    />
    <path
      fill="#2eb67d"
      d="M97 45.2c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9-5.8 12.9-12.9 12.9H97V45.2zm-6.5 0c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9V12.9C64.7 5.8 70.5 0 77.6 0s12.9 5.8 12.9 12.9v32.3z"
    />
    <path
      fill="#ecb22e"
      d="M77.6 97c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9-12.9-5.8-12.9-12.9V97h12.9zm0-6.5c-7.1 0-12.9-5.8-12.9-12.9s5.8-12.9 12.9-12.9h32.3c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H77.6z"
    />
  </svg>
);

/** An MCP call, drawn like the transcript's tool row: the server's logo, what it did, then what on. */
const ToolCall = ({
  mark,
  tool,
  input,
}: {
  mark: ReactNode;
  tool: string;
  input: string;
}) => (
  <div className="flex min-w-0 items-center gap-2 py-0.5">
    <span className="inline-flex shrink-0 items-center gap-1.5 text-[12.5px] font-semibold text-ink">
      {mark}
      {tool}
    </span>
    <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted-soft">
      {input}
    </span>
  </div>
);

const Line = ({
  kind,
  children,
}: {
  kind?: 'add' | 'del';
  children: ReactNode;
}) => (
  <div
    className={cn(
      '-mx-4 px-4 whitespace-pre',
      kind === 'add' && 'bg-[rgb(22_163_74/0.1)] text-[rgb(21_128_61)]',
      kind === 'del' && 'bg-[rgb(220_38_38/0.08)] text-[rgb(185_28_28)]',
      !kind && 'text-muted-ink',
    )}
  >
    {children}
  </div>
);

/** A diff line with its line number. */
const Code = ({
  n,
  kind,
  children,
}: {
  n: number;
  kind?: 'add';
  children: ReactNode;
}) => (
  <div
    className={cn(
      'flex whitespace-pre',
      kind === 'add'
        ? 'bg-[rgb(22_163_74/0.1)] text-[rgb(21_128_61)]'
        : 'text-body-strong',
    )}
  >
    <span className="w-9 shrink-0 pr-2 text-right text-muted-soft select-none">
      {n}
    </span>
    <span className="w-3 shrink-0 text-muted-soft">
      {kind === 'add' ? '+' : ' '}
    </span>
    {children}
  </div>
);

/** A page thumbnail under a canvas card. */
const Thumb = ({
  label,
  active,
  children,
}: {
  label: string;
  active?: boolean;
  children: ReactNode;
}) => (
  <div>
    <div
      className={cn(
        'aspect-[4/3] overflow-hidden rounded-(--radius-md) bg-surface-card ring-1',
        active ? 'ring-2 ring-ink/70' : 'ring-hairline-soft',
      )}
    >
      {children}
    </div>
    <div className="mt-1 truncate text-center type-caption text-muted-ink">
      {label}
    </div>
  </div>
);

const ALL_SLIDES: Slide[] = [
  {
    eyebrow: 'Everyday work',
    title: 'Hand off the busywork',
    body: 'Ask in plain words. I research, write and tidy up, and show you each step as I go.',
    art: (
      <Window
        title="Weekly status"
        icon={<MessageSquareIcon className="size-3.5" />}
      >
        <div className="ml-auto w-fit max-w-[85%] rounded-(--radius-md) bg-surface-card px-3 py-2 type-small text-ink">
          Check my closed Linear issues and Slack updates from this week, then
          write my status update in Notion
        </div>
        <div className="mt-4 flex gap-2.5">
          <Logo size={24} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <ToolCall
              mark={<Mark icon={siLinear} size={14} />}
              tool="Read issues"
              input="9 closed by you this week"
            />
            <ToolCall
              mark={<SlackMark />}
              tool="Searched messages"
              input="Your updates in #eng and #launch"
            />
            <ToolCall
              mark={<Mark icon={siNotion} size={14} />}
              tool="Created a page"
              input="Weekly status update"
            />
          </div>
        </div>
      </Window>
    ),
  },
  {
    eyebrow: 'Review',
    title: 'Review my work like a pull request',
    body: "See every change I made, comment on any line, and send your review back. I'll pick it up from there.",
    art: (
      <Window
        title="Changes · 3 files"
        icon={<GitCompareIcon className="size-3.5" />}
        className="p-0"
      >
        <div className="flex items-center justify-between border-b border-hairline-soft px-3.5 py-1.5 type-caption">
          <span className="font-medium text-ink">src/webhooks/send.ts</span>
          <span className="text-[rgb(21_128_61)]">+4</span>
        </div>
        <div className="py-1.5 font-mono text-[11.5px] leading-5">
          <Code n={11}>{'for (let i = 0; i < 5; i++) {'}</Code>
          <Code n={12} kind="add">
            {'  await sleep(1000)'}
          </Code>
          <div className="border-y border-hairline-soft bg-surface-card/50 px-3 py-2.5 font-sans">
            <div className="overflow-hidden rounded-(--radius-md) bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.05)] ring-1 ring-hairline-soft">
              <div className="flex gap-2.5 p-3">
                <span className="relative size-7 shrink-0 overflow-hidden rounded-full bg-[linear-gradient(135deg,#fbcfe8,#c4b5fd)]">
                  <svg
                    viewBox="0 0 28 28"
                    className="absolute inset-0"
                    aria-hidden="true"
                  >
                    <circle
                      cx="14"
                      cy="11"
                      r="5"
                      fill="#fff"
                      fillOpacity="0.9"
                    />
                    <path
                      d="M4 28c1.5-6 5.5-9 10-9s8.5 3 10 9z"
                      fill="#fff"
                      fillOpacity="0.9"
                    />
                  </svg>
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 type-caption">
                    <span className="font-semibold text-ink">You</span>
                    <span className="text-muted-soft">· just now</span>
                    <span className="ml-auto rounded-full bg-[rgb(234_179_8/0.15)] px-1.5 py-px text-[10px] font-medium text-[rgb(161_98_7)]">
                      Pending
                    </span>
                  </div>
                  <div className="mt-0.5 type-small leading-snug text-body-strong">
                    Back off between retries instead of waiting a fixed second.
                  </div>
                </div>
              </div>
              <div className="border-t border-hairline-soft px-3 py-1.5 type-caption text-muted-soft">
                Reply…
              </div>
            </div>
          </div>
          <Code n={13}>{'  const res = await post(url)'}</Code>
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-hairline-soft bg-surface-card/60 px-3.5 py-2.5">
          <div className="min-w-0">
            <div className="type-caption font-medium text-ink">
              All 3 files reviewed
            </div>
            <div className="truncate type-caption text-muted-ink">
              Send your 2 comments to the agent
            </div>
          </div>
          <span className="flex shrink-0 items-center gap-1 rounded-(--radius-control,8px) bg-cta px-2.5 py-1.5 type-caption font-medium text-on-cta">
            <SendIcon className="size-3" /> Send review
          </span>
        </div>
      </Window>
    ),
  },
  {
    eyebrow: 'Visual answers',
    title: 'Shows, not just tells',
    body: 'When a picture explains it faster, I draw one: diagrams, charts and live previews you can open full size.',
    art: (
      <div className="w-full max-w-[420px]">
        <div className="flex items-start gap-2.5">
          <Logo size={24} />
          <div className="rounded-(--radius-md) bg-surface/80 px-3 py-2 type-small text-ink ring-1 ring-hairline-soft">
            Here's how a webhook moves through the system.
          </div>
        </div>
        <div className="mt-3 ml-[34px] rounded-(--radius-lg) bg-surface p-3 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_16px_40px_-12px_rgb(0_0_0/0.18)] ring-1 ring-hairline-soft">
          <div className="flex items-center gap-2">
            <PresentationIcon className="size-4 text-muted-ink" />
            <span className="flex-1 truncate type-small font-medium text-ink">
              Webhook delivery
            </span>
            <span className="rounded-full bg-surface-card px-2 py-0.5 type-caption text-muted-ink">
              Canvas
            </span>
            <span className="rounded-full bg-surface-card px-2 py-0.5 type-caption text-muted-ink">
              v2
            </span>
            <Maximize2Icon className="size-3.5 text-muted-ink" />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <Thumb label="Flow" active>
              <div className="flex h-full flex-col items-center justify-center gap-1">
                <span className="h-2.5 w-10 rounded-[3px] bg-surface ring-1 ring-hairline" />
                <span className="h-1.5 w-px bg-muted-soft" />
                <span className="h-2.5 w-10 rounded-[3px] bg-accent-3" />
                <span className="h-1.5 w-px bg-muted-soft" />
                <div className="flex gap-1.5">
                  <span className="h-2.5 w-7 rounded-[3px] bg-surface ring-1 ring-hairline" />
                  <span className="h-2.5 w-7 rounded-[3px] bg-surface ring-1 ring-hairline" />
                </div>
              </div>
            </Thumb>
            <Thumb label="Retries">
              <div className="flex h-full items-end gap-1 px-2 pb-2">
                {[30, 55, 40, 80, 62].map(h => (
                  <span
                    key={h}
                    className={cn(
                      'flex-1 rounded-t-[2px]',
                      h === 80 ? 'bg-accent-3' : 'bg-hairline',
                    )}
                    style={{height: `${h}%`}}
                  />
                ))}
              </div>
            </Thumb>
            <Thumb label="Dashboard">
              <div className="flex h-full flex-col gap-1 p-1.5">
                <span className="h-1.5 w-8 rounded-full bg-ink/70" />
                <div className="flex flex-1 gap-1">
                  <span className="flex-1 rounded-[3px] bg-surface ring-1 ring-hairline" />
                  <span className="flex-1 rounded-[3px] bg-accent-3/70" />
                </div>
                <span className="h-3 rounded-[3px] bg-surface ring-1 ring-hairline" />
              </div>
            </Thumb>
          </div>
        </div>
      </div>
    ),
  },
  {
    eyebrow: 'Integrations',
    title: 'Plugs into your tools',
    body: 'Connect the apps you already use, and I can read from them and act in them for you.',
    art: (
      <Window title="Connections" className="pb-5">
        <ServiceRolodex />
      </Window>
    ),
  },
  {
    eyebrow: 'Permissions',
    title: 'You stay in charge',
    body: 'I ask before anything risky, and you decide how much I can do on my own.',
    art: (
      <Window
        title="Approval needed"
        icon={<ShieldCheckIcon className="size-3.5" />}
      >
        <div className="type-small font-medium text-ink">
          Roku wants to edit a file
        </div>
        <div className="mt-3 flex items-center gap-2 rounded-(--radius-md) bg-surface-card px-3 py-2 type-caption text-body-strong">
          <FileTextIcon className="size-3.5 text-muted-ink" />
          reports/q3-summary.md
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <span className="rounded-(--radius-control,8px) px-3 py-1.5 type-caption text-muted-ink ring-1 ring-hairline">
            Deny
          </span>
          <span className="rounded-(--radius-control,8px) bg-cta px-3 py-1.5 type-caption font-medium text-on-cta">
            Allow
          </span>
        </div>
      </Window>
    ),
  },
  {
    eyebrow: 'Code',
    title: 'Writes code when it helps',
    body: "Scripts, spreadsheets, a quick fix in a repo: when the job calls for code, I'll write it.",
    art: (
      <Window
        title="clean_csv.py"
        icon={<FileTextIcon className="size-3.5" />}
        className="font-mono text-[12px] leading-5"
      >
        <Line>import csv</Line>
        <Line kind="del">- rows = list(reader)</Line>
        <Line kind="add">{'+ rows = [r for r in reader if r["email"]]'}</Line>
        <Line>writer.writerows(rows)</Line>
      </Window>
    ),
  },
];

/** Shown from easiest to most involved: ask for help, connect tools, see answers, set limits, review, code. */
const ORDER = [
  'Everyday work',
  'Integrations',
  'Visual answers',
  'Permissions',
  'Review',
  'Code',
];
const SLIDES = [...ALL_SLIDES].sort(
  (a, b) => ORDER.indexOf(a.eyebrow) - ORDER.indexOf(b.eyebrow),
);

const SLIDE_MS = 9000;

/**
 * The right half of onboarding: what Roku can do, one slide at a time. It plays on its own until the user steps
 * through it, then stays where they put it.
 */
export function FeatureSlides() {
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(
    () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );

  // oxlint-disable-next-line react-hooks/exhaustive-deps -- restarts the timer on every slide, so each gets its full time.
  useEffect(() => {
    if (!auto) return;
    const id = setTimeout(() => setI(n => (n + 1) % SLIDES.length), SLIDE_MS);
    return () => clearTimeout(id);
  }, [auto, i]);

  const go = useCallback((n: number) => {
    setAuto(false);
    setI((n + SLIDES.length) % SLIDES.length);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;
      if (e.key === 'ArrowRight') go(i + 1);
      if (e.key === 'ArrowLeft') go(i - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, i]);

  const slide = SLIDES[i]!;

  return (
    <aside className="group/slides relative m-2 ml-0 hidden w-[48%] max-w-[680px] shrink-0 flex-col isolate overflow-hidden rounded-(--radius-xl) bg-[#f6f6f5] lg:flex">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10"
        style={DOTS_STYLE}
      />
      <div className="h-10 shrink-0 [-webkit-app-region:drag]" />
      <div
        key={i}
        className="flex flex-1 animate-in flex-col items-center justify-center px-12 duration-500 fade-in slide-in-from-right-6"
      >
        <div className="flex min-h-[260px] w-full items-center justify-center">
          {slide.art}
        </div>
        <div className="mt-12 type-eyebrow text-muted-ink">{slide.eyebrow}</div>
        <h2 className="mt-1.5 text-center type-h2 text-ink">{slide.title}</h2>
        <p className="mt-2 max-w-[380px] text-center type-body text-muted-ink">
          {slide.body}
        </p>
      </div>

      <div className="flex items-center justify-center gap-3 pb-8">
        <NavButton label="Previous" onClick={() => go(i - 1)}>
          <ChevronLeftIcon className="size-4" />
        </NavButton>
        <div className="flex items-center gap-1.5">
          {SLIDES.map((s, n) => (
            <button
              key={s.title}
              type="button"
              aria-label={s.title}
              aria-current={n === i || undefined}
              onClick={() => go(n)}
              className={cn(
                'relative h-1.5 cursor-pointer overflow-hidden rounded-full transition-all duration-300',
                n === i ? 'w-8 bg-ink/15' : 'w-1.5 bg-ink/20 hover:bg-ink/40',
              )}
            >
              {n === i && (
                <span
                  key={`${i}-${auto}`}
                  className={cn(
                    'absolute inset-y-0 left-0 rounded-full bg-ink/70',
                    auto ? 'animate-[slide-fill_linear_both]' : 'w-full',
                  )}
                  style={
                    auto ? {animationDuration: `${SLIDE_MS}ms`} : undefined
                  }
                />
              )}
            </button>
          ))}
        </div>
        <NavButton label="Next" onClick={() => go(i + 1)}>
          <ChevronRightIcon className="size-4" />
        </NavButton>
      </div>
      <style>
        {'@keyframes slide-fill { from { width: 0 } to { width: 100% } }'}
      </style>
    </aside>
  );
}

function NavButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-ink transition-colors hover:bg-surface/70 hover:text-ink"
    >
      {children}
    </button>
  );
}
