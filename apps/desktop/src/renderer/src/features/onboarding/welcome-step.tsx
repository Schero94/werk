import {CornerDownLeftIcon} from 'lucide-react';

import {Logo} from '@/components/logo';

export function WelcomeStep({onStart}: {onStart: () => void}) {
  return (
    <div
      key="welcome"
      className="flex w-full max-w-[420px] flex-col items-center text-center animate-in fade-in slide-in-from-bottom-2 duration-300"
    >
      <div className="flex size-16 items-center justify-center rounded-2xl border border-hairline-soft bg-surface shadow-[0_12px_40px_-16px_rgba(0,0,0,0.45)]">
        <Logo size={36} animated />
      </div>
      <h1 className="mt-7 text-[28px] font-semibold tracking-[-0.03em] text-ink">
        Welcome to n8n Loop
      </h1>
      <p className="mt-2.5 max-w-[340px] text-[14px] leading-relaxed text-muted-soft">
        A calm, fast workspace for your tasks, code, connected apps and
        autonomous bots.
      </p>
      <button
        type="button"
        onClick={onStart}
        className="mt-8 inline-flex h-10 w-[240px] items-center justify-center rounded-lg bg-ink text-[14px] font-medium text-canvas shadow-sm transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        Get started
      </button>
      <div className="mt-4 hidden items-center gap-1.5 text-[12px] text-muted-soft sm:flex">
        <span>Press</span>
        <kbd className="inline-flex items-center gap-0.5 rounded border border-hairline-soft bg-surface px-1.5 py-0.5 font-sans text-[11px] text-muted-ink">
          <CornerDownLeftIcon className="size-2.5" /> Enter
        </kbd>
      </div>
    </div>
  );
}
