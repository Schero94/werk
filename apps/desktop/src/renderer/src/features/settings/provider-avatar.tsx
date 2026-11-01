import {ItemIcon} from '@/components/item-row';
import {cn} from '@/lib/utils';

const TONES = ['accent-1', 'accent-2', 'accent-3', 'accent-4'] as const;
type Tone = (typeof TONES)[number] | 'neutral';
const KNOWN: Record<string, (typeof TONES)[number]> = {
  anthropic: 'accent-4',
  openai: 'accent-2',
};

const TONE_CLASSES: Record<Tone, string> = {
  'accent-1': 'bg-accent-1 text-on-accent-1',
  'accent-2': 'bg-accent-2 text-on-accent-2',
  'accent-3': 'bg-accent-3 text-on-accent-3',
  'accent-4': 'bg-accent-4 text-on-accent-4',
  neutral: 'bg-surface-card text-ink',
};

function toneFor(id: string): Tone {
  if (id === 'custom') return 'neutral';
  if (KNOWN[id]) return KNOWN[id]!;
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;

  return TONES[h % TONES.length]!;
}

/** A tinted monogram tile that makes each provider recognizable at a glance. */
export function ProviderAvatar({
  providerId,
  name,
  size = 36,
}: {
  providerId: string;
  name: string;
  size?: number;
}) {
  const letters = name.trim().slice(0, 1).toUpperCase() || '?';

  return (
    <ItemIcon
      className={cn(
        'text-[14px] font-semibold',
        TONE_CLASSES[toneFor(providerId)],
      )}
      style={{width: size, height: size}}
    >
      {letters}
    </ItemIcon>
  );
}
