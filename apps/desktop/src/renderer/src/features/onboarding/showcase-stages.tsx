import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  BrainIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronRightIcon,
  ClockIcon,
  CornerDownRightIcon,
  HandIcon,
  LayersIcon,
  LockIcon,
  MessageCircleQuestionIcon,
  MessageSquareIcon,
  MonitorIcon,
  PlugIcon,
  RotateCwIcon,
  SearchIcon,
  SmartphoneIcon,
  SparklesIcon,
  StarIcon,
  ZapIcon,
} from 'lucide-react';
import {useState} from 'react';
import {
  siFigma,
  siGmail,
  siGooglecalendar,
  siGoogledrive,
  siLinear,
  siNotion,
  type SimpleIcon,
} from 'simple-icons';

import {BotFace} from '@/features/bots/bot-face';
import {botColor} from '@/features/bots/bot-palette';
import {RunCard, RunMark} from '@/features/threads/started-card';
import {ViewCard} from '@/features/views/view-card';
import {cn} from '@/lib/utils';

import type {FeatureId} from './showcase-features';

function BrandGlyph({icon, className}: {icon: SimpleIcon; className?: string}) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      className={cn('size-3.5 shrink-0', className)}
      fill="currentColor"
    >
      <path d={icon.path} />
    </svg>
  );
}

/**
 * Real `ViewCard` spec validated against `viewCatalog`.
 * Two distinct chart tabs: Revenue (line chart) first, Support (bar chart) second.
 */
const SAMPLE_VIEW_INPUT = {
  title: 'Weekly pulse',
  icon: 'chart',
  meta: 'Last 6 months',
  source: 'Stripe · Linear',
  spec: {
    root: 'tabs',
    elements: {
      tabs: {
        type: 'Tabs',
        props: {
          tabs: [
            {label: 'Revenue', value: '$48.2k'},
            {label: 'Support', value: '14m avg'},
          ],
          selected: 0,
        },
        children: ['revenueStack', 'supportStack'],
      },
      revenueStack: {
        type: 'Stack',
        props: {},
        children: ['revStats', 'revChart'],
      },
      revStats: {
        type: 'Stats',
        props: {
          items: [
            {label: 'MRR', value: '$48.2k', change: '+22%', good: true},
            {label: 'Net expansion', value: '116%', change: '+4%', good: true},
            {label: 'Churn', value: '1.4%', change: '-0.3%', good: true},
          ],
        },
      },
      revChart: {
        type: 'Chart',
        props: {
          type: 'line',
          values: [34, 37, 39, 43, 45, 48.2],
          labels: ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
          good: true,
        },
      },
      supportStack: {
        type: 'Stack',
        props: {},
        children: ['supportStats', 'supportChart'],
      },
      supportStats: {
        type: 'Stats',
        props: {
          items: [
            {label: 'First reply', value: '14m', change: '-6m', good: true},
            {label: 'Resolved', value: '312', change: '+19%', good: true},
            {label: 'CSAT', value: '98%', change: '+1.2%', good: true},
          ],
        },
      },
      supportChart: {
        type: 'Chart',
        props: {
          type: 'bar',
          values: [42, 58, 51, 64, 55, 42],
          labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
          good: true,
        },
      },
    },
  },
};

function StageToggle({
  options,
  value,
  onChange,
}: {
  options: {value: string; label: string}[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="inline-flex items-center gap-0.5 rounded-lg border border-hairline-soft bg-surface p-0.5">
      {options.map(opt => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          className={cn(
            'rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors',
            value === opt.value
              ? 'bg-ink text-canvas'
              : 'text-muted-ink hover:text-ink',
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

interface PricingTier {
  id: 'starter' | 'pro' | 'team';
  name: string;
  blurb: string;
  monthly: number;
  annual: number;
  popular?: boolean;
  perks: string[];
}

const PRICING_TIERS: PricingTier[] = [
  {
    id: 'starter',
    name: 'Starter',
    blurb: 'For individuals',
    monthly: 0,
    annual: 0,
    perks: ['3 active projects', 'Community support'],
  },
  {
    id: 'pro',
    name: 'Pro',
    blurb: 'For growing makers',
    monthly: 24,
    annual: 19,
    popular: true,
    perks: ['Unlimited projects', 'Custom domains', 'Priority support'],
  },
  {
    id: 'team',
    name: 'Team',
    blurb: 'For shared workspaces',
    monthly: 49,
    annual: 39,
    perks: ['Everything in Pro', 'SAML SSO & roles'],
  },
];

interface InboxItem {
  id: string;
  sender: string;
  initials: string;
  subject: string;
  preview: string;
  time: string;
  unread?: boolean;
  starred?: boolean;
}

const INITIAL_INBOX: InboxItem[] = [
  {
    id: 'm1',
    sender: 'Hannah Lin',
    initials: 'HL',
    subject: 'Q4 launch deck feedback',
    preview: 'Left two notes on the pricing slide before tomorrow.',
    time: '9:42 AM',
    unread: true,
    starred: true,
  },
  {
    id: 'm2',
    sender: 'Marcus Reed',
    initials: 'MR',
    subject: 'Berlin offsite hotel block',
    preview: 'Confirmed 14 rooms at Michelberger through Sunday.',
    time: '8:15 AM',
    unread: true,
  },
  {
    id: 'm3',
    sender: 'Stripe Billing',
    initials: 'SB',
    subject: 'Your November payout is on the way',
    preview: '$18,420.00 will arrive in your bank account Dec 5.',
    time: 'Yesterday',
  },
];

/** Realistic interactive stage for each feature, built with Loop's real card language. */
export function ShowcaseStage({id}: {id: FeatureId}) {
  const [botThreadMode, setBotThreadMode] = useState<'spawn' | 'trigger'>(
    'spawn',
  );

  const [threadMode, setThreadMode] = useState<'steer' | 'collab'>('steer');

  const [protoVariant, setProtoVariant] = useState<'pricing' | 'inbox'>(
    'pricing',
  );

  const [protoWidth, setProtoWidth] = useState<'desktop' | 'compact'>(
    'desktop',
  );

  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>(
    'annual',
  );

  const [selectedTier, setSelectedTier] = useState<'starter' | 'pro' | 'team'>(
    'pro',
  );

  const [inboxItems, setInboxItems] = useState<InboxItem[]>(INITIAL_INBOX);
  const [selectedMailId, setSelectedMailId] = useState<string>('m1');
  const [browserMode, setBrowserMode] = useState<'agent' | 'takeover'>('agent');
  const [selectedInvoice, setSelectedInvoice] = useState<string>('INV-4092');
  const [memorySaved, setMemorySaved] = useState(false);
  const [botApproved, setBotApproved] = useState(false);

  const toggleStar = (mailId: string) => {
    setInboxItems(prev =>
      prev.map(m => (m.id === mailId ? {...m, starred: !m.starred} : m)),
    );
  };

  switch (id) {
    case 'bots-team':
      return (
        <div className="flex h-full w-full flex-col justify-center gap-2.5 p-5 sm:p-6">
          <div className="flex items-center gap-2 text-[12px] text-muted-soft">
            <BotFace
              face="citrus"
              shape="cushion"
              mood="working"
              size={22}
              seed="bug-monitor"
            />
            <span className="font-medium text-ink">Bug Monitor</span>
            <span>asked</span>
            <span className="inline-flex items-center gap-1.5 font-medium text-ink">
              <BotFace
                face="lagoon"
                shape="orb"
                mood="waiting"
                size={16}
                seed="feedback-triage"
              />
              Feedback Triage
            </span>
            <span className="min-w-0 flex-1 truncate text-muted-ink">
              “Are users hitting the checkout timeout too?”
            </span>
          </div>

          <div className="flex items-center justify-end gap-2">
            <div
              className="max-w-[82%] rounded-[18px] px-3.5 py-2 text-[12px] leading-relaxed text-ink"
              style={{
                backgroundColor: `color-mix(in srgb, ${botColor('lagoon')} 14%, var(--color-surface))`,
                border: `1px solid color-mix(in srgb, ${botColor('lagoon')} 26%, transparent)`,
              }}
            >
              Found 3 reports in #support and Gmail since the 10am deploy. All
              mention Safari timeouts, so I drafted a Linear bug ticket.
            </div>
          </div>

          <div className="flex items-start gap-2.5">
            <span className="mt-2.5 shrink-0">
              <BotFace
                face="lagoon"
                shape="orb"
                mood={botApproved ? 'done' : 'waiting'}
                size={22}
                seed="feedback-triage"
              />
            </span>
            <div className="min-w-0 flex-1 overflow-hidden rounded-[16px] border border-hairline bg-surface-card">
              <div className="flex items-start justify-between gap-2 px-3.5 pt-2.5 pb-2">
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium text-ink">
                    Create Urgent issue in Linear and alert #eng-oncall
                  </div>
                  <div className="text-[11px] text-muted-ink">
                    Feedback Triage needs your OK · surfaced in Bug Monitor
                  </div>
                </div>
                <span className="shrink-0 rounded-full border border-hairline-soft bg-surface px-2 py-0.5 text-[10px] text-muted-soft">
                  Hourly · :00
                </span>
              </div>
              <div className="flex items-center justify-end gap-1.5 border-t border-hairline-soft px-3 py-2">
                {botApproved ? (
                  <button
                    type="button"
                    onClick={() => setBotApproved(false)}
                    className="inline-flex items-center gap-1 text-[11px] text-muted-ink hover:text-ink"
                  >
                    <CheckIcon className="size-3" /> Allowed · Feedback Triage
                    filed it · Reset
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setBotApproved(true)}
                      className="rounded-md px-2.5 py-1 text-[11px] text-muted-ink transition-colors hover:bg-floor-hover hover:text-ink"
                    >
                      Don&apos;t allow
                    </button>
                    <button
                      type="button"
                      onClick={() => setBotApproved(true)}
                      className="rounded-md bg-ink px-2.5 py-1 text-[11px] font-medium text-canvas transition-opacity hover:opacity-90"
                    >
                      Allow
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      );

    case 'bots-threads':
      return (
        <div className="flex h-full w-full flex-col justify-center gap-3 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <StageToggle
              value={botThreadMode}
              onChange={v => setBotThreadMode(v as 'spawn' | 'trigger')}
              options={[
                {value: 'spawn', label: 'Bot → creates thread'},
                {value: 'trigger', label: 'Thread → triggers bot'},
              ]}
            />
            <span className="text-[11px] text-muted-soft">
              {botThreadMode === 'spawn'
                ? 'Deep work offloaded'
                : 'Event-driven automation'}
            </span>
          </div>

          {botThreadMode === 'spawn' ? (
            <div className="flex flex-col gap-2.5 animate-in fade-in duration-150">
              <div className="flex items-center gap-2 text-[12px] text-muted-ink">
                <BotFace
                  face="iris"
                  shape="puff"
                  mood="done"
                  size={22}
                  seed="pricing-research"
                />
                <span>
                  <span className="font-medium text-ink">Pricing Research</span>{' '}
                  started a thread for the deep dive and got its answer back:
                </span>
              </div>

              <RunCard
                icon={<MessageSquareIcon size={14} />}
                label="Thread"
                progress="reported back"
                chip="Q4 Launch"
              >
                <div className="flex items-center gap-2.5 px-3 py-2 text-left">
                  <RunMark state="done" />
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink">
                    Compare 4 competitor pricing tiers &amp; SSO limits
                  </span>
                  <ChevronRightIcon className="size-3.5 shrink-0 text-muted-soft" />
                </div>
                <div className="border-t border-hairline-soft px-3 py-2 text-[12px] leading-relaxed text-muted-ink">
                  <span className="font-medium text-ink">Summary:</span> 3 of 4
                  vendors gate SAML SSO behind Enterprise ($45 to $60/seat).
                  Full matrix saved to Notion → Pricing Research.
                </div>
              </RunCard>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5 animate-in fade-in duration-150">
              <div className="flex items-center gap-2.5 rounded-xl border border-hairline-soft bg-surface px-3.5 py-2.5 text-[12px]">
                <RunMark state="done" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-ink">
                    Customer interview synthesis (8 calls)
                  </div>
                  <div className="text-[11px] text-muted-soft">
                    Thread finished · matched trigger &ldquo;When any thread
                    finishes&rdquo;
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full border border-hairline-soft bg-surface-card px-2 py-0.5 text-[10px] font-medium text-ink">
                  <ZapIcon className="size-2.5" /> Fired
                </span>
              </div>

              <div className="overflow-hidden rounded-[16px] border border-hairline bg-surface-card">
                <div className="flex items-center gap-2.5 px-3.5 py-2.5">
                  <BotFace
                    face="moss"
                    shape="drop"
                    mood="done"
                    size={26}
                    seed="notes-archiver"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[12.5px] font-medium text-ink">
                      <span>Notes Archiver</span>
                      <span className="text-[11px] font-normal text-muted-soft">
                        · woken by trigger
                      </span>
                    </div>
                    <div className="text-[11px] text-muted-soft">
                      Gathers finished threads every 15m and logs highlights
                    </div>
                  </div>
                </div>
                <div className="mx-2 mb-2 rounded-[12px] border border-hairline-soft bg-surface px-3 py-2 text-[12px] text-muted-ink">
                  Added 3 key customer takeaways to{' '}
                  <span className="font-medium text-ink">
                    Notion → Weekly Insights
                  </span>{' '}
                  and linked the source thread.
                </div>
              </div>
            </div>
          )}
        </div>
      );

    case 'threads':
      return (
        <div className="flex h-full w-full flex-col justify-center gap-3 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <StageToggle
              value={threadMode}
              onChange={v => setThreadMode(v as 'steer' | 'collab')}
              options={[
                {value: 'steer', label: 'Queue, steer & /btw'},
                {value: 'collab', label: 'Threads & subagents'},
              ]}
            />
            <span className="text-[11px] text-muted-soft">
              {threadMode === 'steer'
                ? 'Never wait to type'
                : 'Parallel execution'}
            </span>
          </div>

          {threadMode === 'steer' ? (
            <div className="flex flex-col gap-2.5 animate-in fade-in duration-150">
              <div className="overflow-hidden rounded-xl border border-hairline bg-surface">
                <div className="flex items-center gap-1.5 border-b border-hairline-soft px-3 py-1.5 text-[11.5px]">
                  <MessageCircleQuestionIcon className="size-3.5 shrink-0 text-muted-ink" />
                  <span className="font-mono text-[11px] font-medium text-muted-ink">
                    /btw
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium text-ink">
                    What time is the Friday design review?
                  </span>
                  <span className="shrink-0 text-[10.5px] text-muted-soft">
                    not saved
                  </span>
                </div>
                <div className="px-3 py-2 text-[12px] text-muted-ink">
                  Friday at{' '}
                  <span className="font-medium text-ink">2:00 PM</span> with
                  Maya &amp; Sam (Google Calendar).
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-hairline bg-surface-card">
                <div className="flex items-center gap-2 px-3 py-2 text-[12px]">
                  <ClockIcon className="size-3.5 shrink-0 text-muted-ink" />
                  <span className="min-w-0 flex-1 truncate text-ink">
                    Also pull the Q3 churn chart before wrapping up
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md border border-hairline-soft bg-surface px-2 py-0.5 text-[10.5px] font-medium text-ink">
                    <CornerDownRightIcon className="size-3" /> Steer
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md bg-ink px-2 py-0.5 text-[10.5px] font-medium text-canvas">
                    <ArrowUpIcon className="size-3" /> Now
                  </span>
                </div>
                <div className="flex items-center gap-2 border-t border-hairline-soft px-3 py-2 text-[12px]">
                  <MessageSquareIcon className="size-3.5 shrink-0 text-muted-ink" />
                  <span className="min-w-0 flex-1 truncate text-muted-ink">
                    <span className="text-ink">From Q4 Launch thread ·</span>{' '}
                    Share the finalized slide link here once ready
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5 animate-in fade-in duration-150">
              <RunCard
                icon={<LayersIcon size={14} />}
                label="3 subagents"
                progress="2 done, 1 working"
              >
                <div className="divide-y divide-hairline-soft">
                  {[
                    {
                      title: 'Pull Q3 retention numbers from Notion & Sheets',
                      state: 'done' as const,
                    },
                    {
                      title: 'Audit onboarding drop-off across 12 recordings',
                      state: 'done' as const,
                    },
                    {
                      title: 'Draft slide outline for Friday exec review',
                      state: 'running' as const,
                    },
                  ].map(agent => (
                    <div
                      key={agent.title}
                      className="flex items-center gap-2.5 px-3 py-2 text-[12px]"
                    >
                      <RunMark state={agent.state} />
                      <span className="min-w-0 flex-1 truncate font-medium text-ink">
                        {agent.title}
                      </span>
                      <span className="shrink-0 text-[11px] text-muted-soft">
                        {agent.state === 'done' ? 'Done' : 'Working'}
                      </span>
                    </div>
                  ))}
                </div>
              </RunCard>

              <div className="flex items-center gap-2 px-1 text-[11.5px] text-muted-soft">
                <MessageSquareIcon className="size-3 shrink-0" />
                <span>
                  Threads can also spawn &amp; message{' '}
                  <span className="text-ink underline decoration-hairline-strong underline-offset-2">
                    sibling threads
                  </span>{' '}
                  in parallel
                </span>
                <span className="h-px flex-1 border-t border-hairline" />
              </div>
            </div>
          )}
        </div>
      );

    case 'apps':
      return (
        <div className="flex h-full w-full flex-col justify-center gap-3 p-5 sm:p-6">
          <div className="ml-auto max-w-[88%] rounded-2xl border border-hairline-soft bg-surface px-3.5 py-2.5 text-[12.5px] leading-relaxed text-ink">
            Check{' '}
            <span className="inline-flex items-center gap-1 rounded-md border border-hairline-soft bg-surface-card px-1.5 py-0.5 text-[11.5px] font-medium">
              <BrandGlyph icon={siGmail} className="size-3" />
              Gmail
            </span>{' '}
            for Q4 launch notes, update{' '}
            <span className="inline-flex items-center gap-1 rounded-md border border-hairline-soft bg-surface-card px-1.5 py-0.5 text-[11.5px] font-medium">
              <BrandGlyph icon={siNotion} className="size-3" />
              Notion
            </span>{' '}
            and hold 30m on{' '}
            <span className="inline-flex items-center gap-1 rounded-md border border-hairline-soft bg-surface-card px-1.5 py-0.5 text-[11.5px] font-medium">
              <BrandGlyph icon={siGooglecalendar} className="size-3" />
              Calendar
            </span>
          </div>

          <RunCard
            icon={<PlugIcon size={14} />}
            label="3 connected apps"
            progress="done · 1.8s"
          >
            <div className="divide-y divide-hairline-soft">
              {[
                {
                  icon: siGmail,
                  app: 'Gmail',
                  action: 'Found thread "Q4 Launch Milestones" (4 messages)',
                },
                {
                  icon: siNotion,
                  app: 'Notion',
                  action: 'Updated Team Hub → Q4 Launch Checklist',
                },
                {
                  icon: siGooglecalendar,
                  app: 'Calendar',
                  action: 'Booked Thu 2:00 PM · Launch sign-off',
                },
              ].map(row => (
                <div
                  key={row.app}
                  className="flex items-center gap-2.5 px-3 py-2 text-[12px]"
                >
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-hairline-soft bg-surface-card text-ink">
                    <BrandGlyph icon={row.icon} className="size-3" />
                  </span>
                  <span className="font-medium text-ink">{row.app}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-soft">
                    {row.action}
                  </span>
                  <CheckIcon className="size-3.5 shrink-0 text-muted-soft" />
                </div>
              ))}
            </div>
          </RunCard>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-soft">
            <span>Also connects:</span>
            {[
              {name: 'Linear', icon: siLinear},
              {name: 'Drive', icon: siGoogledrive},
              {name: 'Figma', icon: siFigma},
            ].map(a => (
              <span
                key={a.name}
                className="inline-flex items-center gap-1 rounded-full border border-hairline-soft bg-surface px-2 py-0.5 text-muted-ink"
              >
                <BrandGlyph icon={a.icon} className="size-2.5" />
                {a.name}
              </span>
            ))}
          </div>
        </div>
      );

    case 'views':
      return (
        <div className="flex h-full w-full items-center justify-center p-4 sm:p-5">
          <div className="w-full max-w-[560px]">
            <ViewCard callId="showcase-view" input={SAMPLE_VIEW_INPUT} />
          </div>
        </div>
      );

    case 'prototypes':
      return (
        <div className="flex h-full w-full flex-col justify-center p-4 sm:p-5">
          <div className="overflow-hidden rounded-[16px] border border-hairline bg-surface-card">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
              <div className="flex items-center gap-2 text-[12px] font-medium text-ink">
                <SparklesIcon className="size-3.5 text-muted-ink" />
                <span>Interactive preview</span>
              </div>
              <div className="flex items-center gap-1.5">
                <StageToggle
                  value={protoVariant}
                  onChange={v => setProtoVariant(v as 'pricing' | 'inbox')}
                  options={[
                    {value: 'pricing', label: 'A: Pricing'},
                    {value: 'inbox', label: 'B: Inbox'},
                  ]}
                />
                <div className="inline-flex items-center rounded-lg border border-hairline-soft bg-surface p-0.5">
                  <button
                    type="button"
                    aria-label="Desktop width"
                    onClick={() => setProtoWidth('desktop')}
                    className={cn(
                      'inline-flex size-6 items-center justify-center rounded-md transition-colors',
                      protoWidth === 'desktop'
                        ? 'bg-selected text-ink'
                        : 'text-muted-soft hover:text-ink',
                    )}
                  >
                    <MonitorIcon className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Compact width"
                    onClick={() => setProtoWidth('compact')}
                    className={cn(
                      'inline-flex size-6 items-center justify-center rounded-md transition-colors',
                      protoWidth === 'compact'
                        ? 'bg-selected text-ink'
                        : 'text-muted-soft hover:text-ink',
                    )}
                  >
                    <SmartphoneIcon className="size-3.5" />
                  </button>
                </div>
              </div>
            </div>

            <div className="mx-2 mb-2 flex h-[296px] justify-center overflow-y-auto rounded-[12px] border border-hairline-soft bg-canvas p-3">
              <div
                className={cn(
                  'my-auto w-full transition-all duration-200',
                  protoWidth === 'compact' && 'max-w-[290px]',
                )}
              >
                {protoVariant === 'pricing' ? (
                  <div className="space-y-3 animate-in fade-in duration-150">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[13px] font-semibold tracking-[-0.01em] text-ink">
                          Plans that scale with your team
                        </div>
                        <div className="text-[11px] text-muted-soft">
                          Switch billing or pick a plan to preview the state
                        </div>
                      </div>
                      <div className="inline-flex items-center rounded-full border border-hairline-soft bg-surface p-0.5 text-[10.5px]">
                        <button
                          type="button"
                          onClick={() => setBillingCycle('monthly')}
                          className={cn(
                            'rounded-full px-2.5 py-0.5 font-medium transition-colors',
                            billingCycle === 'monthly'
                              ? 'bg-ink text-canvas'
                              : 'text-muted-ink hover:text-ink',
                          )}
                        >
                          Monthly
                        </button>
                        <button
                          type="button"
                          onClick={() => setBillingCycle('annual')}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium transition-colors',
                            billingCycle === 'annual'
                              ? 'bg-ink text-canvas'
                              : 'text-muted-ink hover:text-ink',
                          )}
                        >
                          Annual
                          <span className="opacity-75">-20%</span>
                        </button>
                      </div>
                    </div>

                    <div
                      className={cn(
                        'grid gap-2',
                        protoWidth === 'compact'
                          ? 'grid-cols-1'
                          : 'grid-cols-3',
                      )}
                    >
                      {PRICING_TIERS.map(tier => {
                        const price =
                          billingCycle === 'annual'
                            ? tier.annual
                            : tier.monthly;

                        const active = selectedTier === tier.id;

                        return (
                          <button
                            key={tier.id}
                            type="button"
                            onClick={() => setSelectedTier(tier.id)}
                            className={cn(
                              'flex flex-col rounded-xl border p-3 text-left transition-all',
                              active
                                ? 'border-ink bg-surface shadow-sm'
                                : 'border-hairline-soft bg-surface/60 hover:border-hairline-strong hover:bg-floor-hover',
                            )}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[12px] font-semibold text-ink">
                                {tier.name}
                              </span>
                              {tier.popular && (
                                <span className="rounded-full bg-selected px-1.5 py-0.5 text-[9.5px] font-medium text-ink">
                                  Popular
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[10.5px] text-muted-soft">
                              {tier.blurb}
                            </div>
                            <div className="mt-2.5 flex items-baseline gap-0.5">
                              <span className="text-[20px] leading-none font-semibold tracking-[-0.02em] tabular-nums text-ink">
                                ${price}
                              </span>
                              <span className="text-[10.5px] text-muted-soft">
                                /mo
                              </span>
                            </div>
                            <div className="mt-2.5 flex flex-1 flex-col gap-1 border-t border-hairline-soft pt-2">
                              {tier.perks.map(perk => (
                                <div
                                  key={perk}
                                  className="flex items-center gap-1.5 text-[10.5px] text-muted-ink"
                                >
                                  <CheckIcon className="size-2.5 shrink-0 text-ink" />
                                  <span className="truncate">{perk}</span>
                                </div>
                              ))}
                            </div>
                            <div
                              className={cn(
                                'mt-3 flex h-6 items-center justify-center rounded-md text-[10.5px] font-medium transition-colors',
                                active
                                  ? 'bg-ink text-canvas'
                                  : 'border border-hairline-soft bg-surface-card text-ink',
                              )}
                            >
                              {active ? 'Selected' : `Choose ${tier.name}`}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-xl border border-hairline-soft bg-surface animate-in fade-in duration-150">
                    <div className="flex items-center justify-between gap-2 border-b border-hairline-soft px-3 py-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[12px] font-semibold text-ink">
                          Inbox
                        </span>
                        <span className="rounded-full bg-selected px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-ink">
                          {inboxItems.filter(m => m.unread).length} unread
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 rounded-md border border-hairline-soft bg-surface-card px-2 py-0.5 text-[10.5px] text-muted-soft">
                        <SearchIcon className="size-2.5" />
                        <span>Filter mail…</span>
                      </div>
                    </div>

                    <div className="divide-y divide-hairline-soft">
                      {inboxItems.map(mail => {
                        const selected = selectedMailId === mail.id;

                        return (
                          <div
                            key={mail.id}
                            className={cn(
                              'flex items-start gap-2.5 px-3 py-2.5 transition-colors',
                              selected
                                ? 'bg-selected/70'
                                : 'hover:bg-floor-hover',
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedMailId(mail.id)}
                              className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                            >
                              <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border border-hairline-soft bg-surface-card text-[10px] font-semibold text-ink">
                                {mail.initials}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span
                                    className={cn(
                                      'truncate text-[11.5px]',
                                      mail.unread
                                        ? 'font-semibold text-ink'
                                        : 'font-medium text-muted-ink',
                                    )}
                                  >
                                    {mail.sender}
                                  </span>
                                  <span className="shrink-0 text-[10px] tabular-nums text-muted-soft">
                                    {mail.time}
                                  </span>
                                </div>
                                <div className="truncate text-[11.5px] font-medium text-ink">
                                  {mail.subject}
                                </div>
                                <div className="truncate text-[10.5px] text-muted-soft">
                                  {mail.preview}
                                </div>
                              </div>
                            </button>
                            <button
                              type="button"
                              aria-label={
                                mail.starred ? 'Unstar message' : 'Star message'
                              }
                              onClick={() => toggleStar(mail.id)}
                              className="mt-0.5 shrink-0 p-0.5 text-muted-soft transition-colors hover:text-ink"
                            >
                              <StarIcon
                                className={cn(
                                  'size-3.5',
                                  mail.starred && 'fill-current text-ink',
                                )}
                              />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      );

    case 'browser':
      return (
        <div className="flex h-full w-full flex-col justify-center gap-2.5 p-4 sm:p-5">
          <div className="overflow-hidden rounded-[14px] border border-hairline bg-surface shadow-sm">
            <div className="flex items-center gap-2 border-b border-hairline-soft bg-surface-card px-3 py-2">
              <div className="flex items-center gap-1 text-muted-soft">
                <ArrowLeftIcon className="size-3" />
                <ArrowRightIcon className="size-3 opacity-40" />
                <RotateCwIcon className="ml-0.5 size-3" />
              </div>
              <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-hairline-soft bg-surface px-2.5 py-1 text-[11px] text-muted-ink">
                <LockIcon className="size-2.5 shrink-0 text-muted-soft" />
                <span className="truncate">
                  billing.acme-cloud.io/invoices?quarter=Q4
                </span>
              </div>
              <span className="shrink-0 rounded-full border border-hairline-soft bg-surface px-2 py-0.5 text-[10px] font-medium text-ink">
                Signed in
              </span>
            </div>

            <div className="space-y-2.5 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[12.5px] font-semibold text-ink">
                    Q4 Vendor Invoices
                  </div>
                  <div className="text-[11px] text-muted-soft">
                    {browserMode === 'agent'
                      ? 'Loop filtered unpaid invoices and selected the one due Friday'
                      : 'You are in control. Click any invoice row to inspect it.'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setBrowserMode(m => (m === 'agent' ? 'takeover' : 'agent'))
                  }
                  className={cn(
                    'inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors',
                    browserMode === 'takeover'
                      ? 'border-ink bg-ink text-canvas'
                      : 'border-hairline-soft bg-surface-card text-ink hover:border-hairline-strong',
                  )}
                >
                  <HandIcon className="size-3" />
                  {browserMode === 'agent' ? 'Take over' : 'Hand back to Loop'}
                </button>
              </div>

              <div className="divide-y divide-hairline-soft overflow-hidden rounded-lg border border-hairline-soft">
                {[
                  {
                    id: 'INV-4092',
                    vendor: 'CloudScale Hosting',
                    due: 'Due Fri',
                    amount: '$4,280',
                  },
                  {
                    id: 'INV-4089',
                    vendor: 'Figma Organization',
                    due: 'Paid',
                    amount: '$1,440',
                  },
                  {
                    id: 'INV-4084',
                    vendor: 'Linear Workspace',
                    due: 'Paid',
                    amount: '$960',
                  },
                ].map(inv => {
                  const active = selectedInvoice === inv.id;

                  return (
                    <button
                      key={inv.id}
                      type="button"
                      onClick={() => setSelectedInvoice(inv.id)}
                      className={cn(
                        'flex w-full items-center gap-2.5 px-3 py-2 text-left text-[11.5px] transition-colors',
                        active
                          ? 'bg-selected text-ink'
                          : 'bg-surface text-muted-ink hover:bg-floor-hover',
                      )}
                    >
                      <span className="font-mono text-[11px] text-muted-soft">
                        {inv.id}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-medium text-ink">
                        {inv.vendor}
                      </span>
                      <span className="text-[10.5px] text-muted-soft">
                        {inv.due}
                      </span>
                      <span className="font-medium tabular-nums text-ink">
                        {inv.amount}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-[10px] border border-hairline-soft bg-surface px-3 py-2 text-[12px]">
            <CheckCircle2Icon className="size-3.5 shrink-0 text-success-ink" />
            <span className="min-w-0 flex-1 truncate text-ink">
              {browserMode === 'agent'
                ? `Extracted ${selectedInvoice} and matched it with your Q4 budget sheet`
                : 'Paused while you interact with the page'}
            </span>
            <span className="shrink-0 text-[11px] text-muted-soft">
              Open chat
            </span>
          </div>
        </div>
      );

    case 'memory':
      return (
        <div className="flex h-full w-full flex-col justify-center gap-3 p-5 sm:p-6">
          <div className="overflow-hidden rounded-[16px] border border-hairline bg-surface-card">
            <div className="flex items-center gap-2 px-4 pt-2.5 pb-2 text-[12px] font-medium text-ink">
              <BrainIcon className="size-3.5 text-muted-ink" />
              <span>{memorySaved ? 'Remembered' : 'Remember this?'}</span>
              <span className="text-[11px] font-normal text-muted-ink">
                · Your memory
              </span>
            </div>
            <div className="mx-2 flex flex-col gap-1 rounded-[12px] border border-hairline-soft bg-surface px-3 py-2.5">
              <p className="text-[12px] font-medium text-ink">
                Open executive updates with the outcome first, then keep bullets
                under four lines.
              </p>
              <p className="text-[11px] text-muted-ink">
                Applied across every workspace and bot automatically.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 px-4 py-2">
              {memorySaved ? (
                <button
                  type="button"
                  onClick={() => setMemorySaved(false)}
                  className="inline-flex items-center gap-1 text-[11px] text-muted-ink hover:text-ink"
                >
                  <CheckIcon className="size-3" /> Saved to your memory · Undo
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setMemorySaved(true)}
                    className="rounded-md px-2.5 py-1 text-[11px] text-muted-ink transition-colors hover:bg-floor-hover hover:text-ink"
                  >
                    Dismiss
                  </button>
                  <button
                    type="button"
                    onClick={() => setMemorySaved(true)}
                    className="rounded-md bg-ink px-2.5 py-1 text-[11px] font-medium text-canvas transition-opacity hover:opacity-90"
                  >
                    Remember
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {[
              'Weekly sync notes live in Notion → Team Hub',
              'Avoid scheduling calls before 10:30 AM',
            ].map(fact => (
              <div
                key={fact}
                className="flex items-start gap-2 rounded-xl border border-hairline-soft bg-surface px-3 py-2 text-[11px] text-muted-ink"
              >
                <CheckIcon className="mt-0.5 size-3 shrink-0 text-muted-soft" />
                <span>{fact}</span>
              </div>
            ))}
          </div>
        </div>
      );
  }
}
