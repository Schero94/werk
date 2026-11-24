import {defineRegistry} from '@json-render/react';
import {viewCatalog} from '@n8n-loop/protocol/host-api/views';
import {Children} from 'react';

import {cn} from '@/lib/utils';

import {Chart, Choice, Form, ROWS_CLS, Tabs} from './view-controls';
import {
  Act,
  Chip,
  Group,
  Inline,
  Mark,
  Range,
  Row,
  Steps,
  Tile,
} from './view-kit';
import {TONE_TEXT, type Tone, iconOf} from './view-shared';

const toneText = (good?: boolean) =>
  good === undefined
    ? 'text-muted-soft'
    : good
      ? TONE_TEXT.good
      : TONE_TEXT.bad;

/** How each catalog component is drawn, from the subagent card's parts in view-kit.tsx. */
export const {registry: viewRegistry} = defineRegistry(viewCatalog, {
  components: {
    Stack: ({props, children}) => (
      <div
        className={cn(
          'flex min-w-0',
          props.direction === 'horizontal'
            ? 'flex-row flex-wrap items-center gap-2'
            : 'flex-col gap-3',
        )}
      >
        {children}
      </div>
    ),

    Tabs: ({props, children}) => (
      <Tabs tabs={props.tabs} selected={props.selected}>
        {children}
      </Tabs>
    ),

    Rows: ({children}) => (
      <ul className="[&>*+*]:border-t [&>*+*]:border-hairline-soft">
        {children}
      </ul>
    ),

    Group: ({props}) => <Group label={props.label} count={props.count} />,

    Row: ({props, children, emit, on}) => {
      const press = on('press').bound;
      const mark = props.mark && iconOf(props.mark.icon);
      const lead = props.tile ? (
        <Tile
          text={props.tile.text}
          icon={iconOf(props.tile.icon)}
          color={props.tile.color}
        />
      ) : mark ? (
        <Mark icon={mark} tone={props.mark?.tone} />
      ) : undefined;

      const hasDetails = Children.count(children) > 0;

      return (
        <Row
          lead={lead}
          title={<Inline text={props.title} />}
          qualifier={props.qualifier && <Inline text={props.qualifier} />}
          tag={
            props.tag && <Chip tone={props.tag.tone}>{props.tag.label}</Chip>
          }
          sub={props.sub && <Inline text={props.sub} />}
          value={props.value && <Inline text={props.value} />}
          valueSub={
            props.valueSub && (
              <span
                className={
                  props.valueTone
                    ? TONE_TEXT[props.valueTone as Tone]
                    : undefined
                }
              >
                <Inline text={props.valueSub} />
              </span>
            )
          }
          quiet={props.quiet}
          open={props.open}
          action={
            props.button && press ? (
              <Act onClick={() => emit('press')}>{props.button}</Act>
            ) : undefined
          }
          onPress={!props.button && press ? () => emit('press') : undefined}
        >
          {hasDetails ? children : undefined}
        </Row>
      );
    },

    Section: ({props, children}) => (
      <div className="flex flex-col gap-1">
        <span className="type-caption font-medium text-muted-soft">
          {props.label}
        </span>
        {children}
      </div>
    ),

    Text: ({props}) => (
      <div className="flex flex-col gap-0.5">
        {props.label && (
          <span className="type-caption font-medium text-muted-soft">
            {props.label}
          </span>
        )}
        <p
          className={cn(
            'm-0 type-small',
            props.tone === 'muted'
              ? 'type-caption text-muted-ink'
              : props.tone === 'strong'
                ? 'font-medium text-ink'
                : 'text-body-strong',
          )}
        >
          <Inline text={props.text} />
        </p>
      </div>
    ),

    Headline: ({props}) => (
      <div className="flex items-end gap-3">
        <span className="text-[28px] leading-none font-light text-ink tabular-nums">
          {props.value}
        </span>
        <span className="flex min-w-0 flex-col gap-px pb-0.5">
          {(props.title || props.change) && (
            <span className="flex items-baseline gap-2 type-small">
              {props.title && (
                <span className="font-medium text-ink">{props.title}</span>
              )}
              {props.change && (
                <span className={cn('tabular-nums', toneText(props.good))}>
                  {props.change}
                </span>
              )}
            </span>
          )}
          {props.detail && (
            <span className="truncate type-caption text-muted-soft">
              <Inline text={props.detail} />
            </span>
          )}
        </span>
      </div>
    ),

    Stats: ({props}) => (
      <div
        className="grid gap-3"
        style={{
          gridTemplateColumns: `repeat(${props.items.length}, minmax(0, 1fr))`,
        }}
      >
        {props.items.map((s, n) => (
          <span
            key={`${n}-${s.label}`}
            className="flex min-w-0 flex-col gap-0.5"
          >
            <span className="truncate type-caption text-muted-soft">
              {s.label}
            </span>
            <span className="text-[20px] leading-tight font-light text-ink tabular-nums">
              {s.value}
            </span>
            {s.change && (
              <span
                className={cn('type-caption tabular-nums', toneText(s.good))}
              >
                {s.change}
              </span>
            )}
          </span>
        ))}
      </div>
    ),

    Fields: ({props}) => (
      <dl className="m-0 flex flex-col gap-1 type-caption">
        {props.items.map((f, n) => (
          <div
            key={`${n}-${f.label}`}
            className={cn('flex gap-3', props.split && 'justify-between')}
          >
            <dt className="w-16 shrink-0 text-muted-soft">{f.label}</dt>
            <dd
              className={cn(
                'm-0 min-w-0',
                f.strong ? 'font-medium text-ink' : 'text-body-strong',
                props.split && 'text-right',
              )}
            >
              <Inline text={f.value} />
            </dd>
          </div>
        ))}
      </dl>
    ),

    Route: ({props}) => (
      <ol className="m-0 flex list-none flex-col gap-1 p-0 type-caption">
        {props.stops.flatMap((s, n) => [
          <li key={`s${n}`} className="flex gap-3">
            <span className="w-[4.75rem] shrink-0 whitespace-nowrap text-ink tabular-nums">
              <Inline text={s.time ?? ''} />
            </span>
            {s.code && <span className="font-medium text-ink">{s.code}</span>}
            <span className="truncate text-muted-ink">{s.place}</span>
          </li>,
          ...(s.leg && n < props.stops.length - 1
            ? [
                <li key={`l${n}`} className="flex gap-3 text-muted-soft">
                  <span className="w-[4.75rem] shrink-0 text-center">│</span>
                  {s.leg}
                </li>,
              ]
            : []),
        ])}
      </ol>
    ),

    Days: ({props}) => {
      const min = Math.min(...props.items.map(d => d.low));
      const max = Math.max(...props.items.map(d => d.high));
      const unit = props.unit ?? '';

      return (
        <ul className={ROWS_CLS}>
          {props.items.map((d, n) => {
            const Icon = iconOf(d.icon);

            return (
              <li
                key={`${n}-${d.label}`}
                className="flex items-center gap-3 px-3 py-2 type-small"
              >
                <span className="w-11 shrink-0 truncate font-medium text-ink">
                  {d.label}
                </span>
                {Icon && <Icon size={14} className="shrink-0 text-muted-ink" />}
                <span className="w-24 shrink-0 truncate type-caption text-muted-ink">
                  {d.note}
                </span>
                <span className="w-8 shrink-0 text-right text-muted-soft tabular-nums">
                  {d.low}
                  {unit}
                </span>
                <Range lo={d.low} hi={d.high} min={min} max={max} />
                <span className="w-8 shrink-0 text-ink tabular-nums">
                  {d.high}
                  {unit}
                </span>
              </li>
            );
          })}
        </ul>
      );
    },

    Events: ({props}) => (
      <ul className={ROWS_CLS}>
        {props.items.map((e, n) => (
          <li
            key={`${n}-${e.time}`}
            className="flex gap-3 px-3 py-2 type-caption"
          >
            <span className="w-16 shrink-0 text-muted-soft tabular-nums">
              {e.time}
            </span>
            <span
              className={n === 0 ? 'font-medium text-ink' : 'text-body-strong'}
            >
              <Inline text={e.title} />
            </span>
            {e.detail && (
              <span className="ml-auto truncate text-muted-soft">
                {e.detail}
              </span>
            )}
          </li>
        ))}
      </ul>
    ),

    Schedule: ({props}) => (
      <ul className={ROWS_CLS}>
        {props.items.map((e, n) => (
          <li
            key={`${n}-${e.start}`}
            className="flex items-start gap-3 px-3 py-2"
          >
            <span className="flex w-11 shrink-0 flex-col type-caption tabular-nums">
              <span className="text-ink">{e.start}</span>
              {e.end && <span className="text-muted-soft">{e.end}</span>}
            </span>
            <span
              className={cn(
                'mt-0.5 h-8 w-0.5 shrink-0 rounded-full',
                e.quiet ? 'bg-hairline-strong' : 'bg-ink/60',
              )}
            />
            <span className="flex min-w-0 flex-col gap-px">
              <span
                className={cn(
                  'truncate type-small',
                  e.quiet ? 'text-muted-ink' : 'font-medium text-ink',
                )}
              >
                <Inline text={e.title} />
              </span>
              {e.detail && (
                <span className="truncate type-caption text-muted-soft">
                  <Inline text={e.detail} />
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    ),

    Steps: ({props}) => <Steps steps={props.steps} at={props.at} />,

    Compare: ({props}) => (
      <div
        className="grid type-small"
        style={{
          gridTemplateColumns: `88px repeat(${props.columns.length}, minmax(0, 1fr))`,
        }}
      >
        <span />
        {props.columns.map((c, n) => (
          <span
            key={`${n}-${c}`}
            className="truncate px-3 py-2 type-caption font-medium text-muted-soft"
          >
            {c}
          </span>
        ))}
        {props.rows.map((r, rn) => (
          <div key={`${rn}-${r.label}`} className="contents">
            <span className="border-t border-hairline-soft px-3 py-2 type-caption text-muted-soft">
              {r.label}
            </span>
            {props.columns.map((_, n) => (
              <span
                key={n}
                className={cn(
                  'border-t border-hairline-soft px-3 py-2 tabular-nums',
                  r.best === n ? 'font-medium text-ink' : 'text-muted-ink',
                )}
              >
                <Inline text={r.values[n] ?? ''} />
              </span>
            ))}
          </div>
        ))}
      </div>
    ),

    Chart: ({props}) => <Chart {...props} />,

    Progress: ({props}) => {
      const pct = Math.max(
        0,
        Math.min(100, (props.value / (props.max ?? 100)) * 100),
      );

      return (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-3 type-caption">
            <span className="text-body-strong">{props.label}</span>
            <span className="text-muted-soft tabular-nums">
              {props.detail ?? `${Math.round(pct)}%`}
            </span>
          </div>
          <span className="relative h-1 rounded-full bg-ink/8">
            <span
              className="absolute inset-y-0 left-0 rounded-full bg-ink/60"
              style={{width: `${pct}%`}}
            />
          </span>
        </div>
      );
    },

    Choice: ({props}) => <Choice {...props} />,

    Form: ({props}) => <Form fields={props.fields} layout={props.layout} />,

    Button: ({props, emit}) => (
      <Act primary={props.primary} onClick={() => emit('press')}>
        {props.label}
      </Act>
    ),
  },
  // Handled by the card, which knows the thread; see view-card.tsx.
  actions: {
    reply: async () => {},
    open: async () => {},
  },
});
