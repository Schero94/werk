import {useEffect, useState, useSyncExternalStore} from 'react';
import {
  type SimpleIcon,
  siFigma,
  siGithub,
  siGmail,
  siGoogledrive,
  siJira,
  siLinear,
  siN8n,
  siNotion,
  siPosthog,
  siSentry,
  siStripe,
  siSupabase,
} from 'simple-icons';

import {getColorMode, subscribeTheme} from '@/lib/theme';

/** Popular services people connect over MCP. Bundled, so the welcome screen needs no network. */
const SERVICES: SimpleIcon[] = [
  siGithub,
  siLinear,
  siNotion,
  siFigma,
  siGmail,
  siGoogledrive,
  siJira,
  siSentry,
  siPosthog,
  siStripe,
  siSupabase,
  siN8n,
];

const TICK_MS = 1800;

/** Perceived brightness (0–255) of a brand colour, to spot marks too dark to read on a dark surface. */
const brightness = (hex: string) => {
  const n = parseInt(hex, 16);

  return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000;
};

export function Mark({icon, size = 16}: {icon: SimpleIcon; size?: number}) {
  const mode = useSyncExternalStore(subscribeTheme, getColorMode);
  // Near-black brand marks (GitHub, Notion, Stripe…) vanish on dark surfaces, so they take the text colour there.
  const useInk = mode === 'dark' && brightness(icon.hex) < 110;

  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={useInk ? 'text-ink' : undefined}
      fill={useInk ? 'currentColor' : `#${icon.hex}`}
      aria-hidden="true"
    >
      <path d={icon.path} />
    </svg>
  );
}

/** "Works with ⟨service⟩": the service flips over like a rolodex card, with the rest of the set below. */
export function ServiceRolodex({className}: {className?: string}) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const id = setInterval(() => setI(n => (n + 1) % SERVICES.length), TICK_MS);

    return () => clearInterval(id);
  }, []);

  const current = SERVICES[i]!;

  return (
    <div className={className}>
      <div className="flex items-center gap-2 type-body text-muted-ink">
        Works with
        <span className="relative inline-flex h-8 min-w-36 items-center [perspective:400px]">
          <span
            key={current.slug}
            className="inline-flex origin-[50%_0%] animate-[rolodex_420ms_var(--ease-out)_both] items-center gap-2 rounded-(--radius-md) border border-hairline-soft bg-surface px-2.5 py-1 shadow-[0_1px_2px_rgb(0_0_0/0.05)]"
          >
            <Mark icon={current} />
            <span className="type-body-strong text-ink">{current.title}</span>
          </span>
        </span>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-1">
        {SERVICES.map((s, n) => (
          <button
            key={s.slug}
            type="button"
            title={s.title}
            onClick={() => setI(n)}
            className={
              n === i
                ? 'flex size-8 items-center justify-center rounded-(--radius-md) bg-surface-card ring-1 ring-hairline transition-all'
                : 'flex size-8 items-center justify-center rounded-(--radius-md) opacity-40 grayscale transition-[opacity,filter] hover:opacity-80 hover:grayscale-0'
            }
          >
            <Mark icon={s} size={16} />
          </button>
        ))}
        <span className="ml-1 basis-full pt-1 type-caption text-muted-soft">
          and any MCP server
        </span>
      </div>
      <style>{`@keyframes rolodex { from { transform: rotateX(-90deg); opacity: 0 } to { transform: rotateX(0); opacity: 1 } }`}</style>
    </div>
  );
}
