import {CheckIcon, MonitorIcon} from 'lucide-react';
import {useEffect} from 'react';

import type {ColorMode, ThemePreference} from '@/lib/theme';
import {cn} from '@/lib/utils';

export function AppearanceStep({
  mode,
  preference,
  onPick,
  onNext,
}: {
  mode: ColorMode;
  preference: ThemePreference;
  onPick: (pref: ThemePreference) => void;
  onNext: () => void;
}) {
  // Left / Right arrows switch between Light and Dark effortlessly.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onPick('light');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onPick('dark');
      }
    };

    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, [onPick]);

  const isSystem = preference === 'system';

  return (
    <div
      key="appearance"
      className="flex w-full max-w-[460px] flex-col items-center animate-in fade-in slide-in-from-bottom-2 duration-200"
    >
      <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-ink">
        Choose your style
      </h1>
      <p className="mt-1.5 text-[14px] text-muted-soft">
        You can change this anytime in Settings.
      </p>
      <div
        role="group"
        aria-label="Appearance"
        className="mt-8 flex w-full gap-3 sm:gap-4"
      >
        <ThemePreviewCard
          mode="light"
          selected={mode === 'light' && !isSystem}
          onSelect={() => onPick('light')}
        />
        <ThemePreviewCard
          mode="dark"
          selected={mode === 'dark' && !isSystem}
          onSelect={() => onPick('dark')}
        />
      </div>

      <button
        type="button"
        aria-pressed={isSystem}
        onClick={() => onPick(isSystem ? mode : 'system')}
        className={cn(
          'mt-4 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
          isSystem
            ? 'border-ink bg-selected text-ink'
            : 'border-hairline-soft text-muted-soft hover:border-hairline hover:text-ink',
        )}
      >
        <MonitorIcon className="size-3" />
        Match system
        {isSystem && <CheckIcon className="size-3" />}
      </button>

      <button
        type="button"
        onClick={onNext}
        className="mt-7 inline-flex h-10 w-[240px] items-center justify-center rounded-lg bg-ink text-[14px] font-medium text-canvas transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        Continue
      </button>
    </div>
  );
}

/** Miniature Light / Dark desktop window preview, Linear-style. */
function ThemePreviewCard({
  mode,
  selected,
  onSelect,
}: {
  mode: ColorMode;
  selected: boolean;
  onSelect: () => void;
}) {
  const isDark = mode === 'dark';

  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        'group flex min-w-0 flex-1 flex-col items-start rounded-xl p-1 text-left transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        selected
          ? 'ring-2 ring-ink ring-offset-2 ring-offset-canvas'
          : 'ring-1 ring-hairline-soft hover:ring-hairline',
      )}
    >
      <div
        className={cn(
          'flex h-[132px] w-full overflow-hidden rounded-lg border',
          isDark
            ? 'border-[#2c2c30] bg-[#161618]'
            : 'border-[#e4e4e7] bg-[#fafafa]',
        )}
      >
        {/* Mini sidebar */}
        <div
          className={cn(
            'flex w-[32%] min-w-[44px] max-w-[64px] shrink-0 flex-col gap-2 border-r p-2 sm:p-2.5',
            isDark
              ? 'border-[#252529] bg-[#1c1c1f]'
              : 'border-[#ececef] bg-[#f3f3f5]',
          )}
        >
          <div className="flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-[#ff5f57]" />
            <span className="size-1.5 rounded-full bg-[#febc2e]" />
            <span className="size-1.5 rounded-full bg-[#28c840]" />
          </div>
          <div className="mt-1 space-y-1.5">
            <div
              className={cn(
                'h-2 w-[78%] rounded-sm',
                isDark ? 'bg-[#34343a]' : 'bg-[#d8d8de]',
              )}
            />
            <div
              className={cn(
                'h-1.5 w-[60%] rounded-sm',
                isDark ? 'bg-[#26262b]' : 'bg-[#e5e5ea]',
              )}
            />
            <div
              className={cn(
                'h-1.5 w-[88%] rounded-sm',
                isDark ? 'bg-[#26262b]' : 'bg-[#e5e5ea]',
              )}
            />
          </div>
        </div>
        {/* Mini canvas */}
        <div className="flex min-w-0 flex-1 flex-col justify-between overflow-hidden p-2.5 sm:p-3">
          <div className="space-y-1.5">
            <div
              className={cn(
                'h-2 w-[65%] max-w-24 rounded-sm',
                isDark ? 'bg-[#3a3a42]' : 'bg-[#d4d4dc]',
              )}
            />
            <div
              className={cn(
                'h-1.5 w-[90%] max-w-36 rounded-sm',
                isDark ? 'bg-[#242429]' : 'bg-[#e7e7ec]',
              )}
            />
          </div>
          <div
            className={cn(
              'h-7 w-full rounded-md border',
              isDark
                ? 'border-[#2c2c32] bg-[#1f1f23]'
                : 'border-[#e4e4e8] bg-white',
            )}
          />
        </div>
      </div>

      <div className="flex w-full items-center justify-between px-2.5 py-2">
        <span className="text-[13px] font-medium text-ink">
          {isDark ? 'Dark' : 'Light'}
        </span>
        {selected && <CheckIcon className="size-3.5 text-ink" />}
      </div>
    </button>
  );
}
