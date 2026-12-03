import {ChevronRightIcon, Loader2Icon} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';

import {cn} from '@/lib/utils';

import {type FeatureId, SHOWCASE_FEATURES} from './showcase-features';
import {ShowcaseStage} from './showcase-stages';

/**
 * Final onboarding step: interactive tour of Loop's core capabilities (bots, threads, connected apps,
 * rich views, prototypes, built-in browser, and long-term memory).
 */
export function ShowcaseStep({
  busy,
  onFinish,
}: {
  busy: boolean;
  onFinish: () => void;
}) {
  const [activeId, setActiveId] = useState<FeatureId>('bots-team');
  const tabRefs = useRef<Partial<Record<FeatureId, HTMLButtonElement | null>>>(
    {},
  );

  const activeIndex = Math.max(
    0,
    SHOWCASE_FEATURES.findIndex(f => f.id === activeId),
  );

  const feature = SHOWCASE_FEATURES[activeIndex] ?? SHOWCASE_FEATURES[0];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      const step = (delta: number) => {
        e.preventDefault();
        const target =
          SHOWCASE_FEATURES[
            (activeIndex + delta + SHOWCASE_FEATURES.length) %
              SHOWCASE_FEATURES.length
          ];

        if (!target) return;
        setActiveId(target.id);

        if (document.activeElement?.getAttribute('role') === 'tab') {
          tabRefs.current[target.id]?.focus();
        }
      };

      if (e.key === 'ArrowDown') {
        step(1);
      } else if (e.key === 'ArrowUp') {
        step(-1);
      }
    };

    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, [activeIndex]);

  if (!feature) return null;

  return (
    <div
      key="showcase"
      className="flex w-full max-w-[900px] flex-col items-center animate-in fade-in slide-in-from-bottom-2 duration-200"
    >
      <div className="text-center">
        <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-ink">
          What you can do in Loop
        </h1>
        <p className="mt-1.5 text-[14px] text-muted-soft">
          Click any feature to see how it looks in action.
        </p>
      </div>

      {/* Fixed-height stage keeps the left feature rail completely stationary when switching items. */}
      <div className="mt-6 grid w-full grid-cols-1 gap-4 md:grid-cols-[235px_minmax(0,1fr)] md:items-start">
        <div
          role="tablist"
          aria-label="Loop features"
          className="flex flex-col gap-1"
        >
          {SHOWCASE_FEATURES.map(f => {
            const Icon = f.icon;
            const selected = f.id === feature.id;

            return (
              <button
                key={f.id}
                ref={el => {
                  tabRefs.current[f.id] = el;
                }}
                role="tab"
                type="button"
                tabIndex={selected ? 0 : -1}
                aria-selected={selected}
                onClick={() => setActiveId(f.id)}
                className={cn(
                  'flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                  selected
                    ? 'bg-selected text-ink'
                    : 'text-muted-ink hover:bg-floor-hover hover:text-ink',
                )}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon
                    className={cn(
                      'size-4 shrink-0',
                      selected ? 'text-ink' : 'text-muted-soft',
                    )}
                  />
                  <span className="truncate text-[13px] font-medium">
                    {f.shortLabel}
                  </span>
                </span>
                <ChevronRightIcon
                  className={cn(
                    'size-3.5 shrink-0 text-muted-soft transition-opacity',
                    selected ? 'opacity-100' : 'opacity-0',
                  )}
                />
              </button>
            );
          })}
        </div>

        <div
          key={feature.id}
          role="tabpanel"
          className="flex flex-col overflow-hidden rounded-2xl border border-hairline bg-surface-card/35 shadow-[0_12px_36px_-18px_rgba(0,0,0,0.28)] animate-in fade-in duration-150 md:h-[468px]"
        >
          <div className="min-h-[340px] flex-1 overflow-y-auto">
            <ShowcaseStage id={feature.id} />
          </div>
          <div className="shrink-0 border-t border-hairline-soft bg-surface px-5 py-3.5 md:h-[88px]">
            <div className="text-[14px] font-semibold text-ink">
              {feature.title}
            </div>
            <p className="mt-0.5 line-clamp-2 text-[12.5px] leading-relaxed text-muted-soft">
              {feature.subtitle}
            </p>
          </div>
        </div>
      </div>

      <div className="mt-6">
        <button
          type="button"
          disabled={busy}
          onClick={onFinish}
          className="inline-flex h-10 w-[240px] items-center justify-center gap-2 rounded-lg bg-ink text-[14px] font-medium text-canvas shadow-sm transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
        >
          {busy && <Loader2Icon className="size-4 animate-spin" />}
          Start using Loop
        </button>
      </div>
    </div>
  );
}
