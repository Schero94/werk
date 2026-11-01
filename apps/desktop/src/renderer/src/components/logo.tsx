import {Mascot} from '@/components/mascot';
import {cn} from '@/lib/utils';

/** Rokura's logo: the mascot on its accent tile. `size` is the tile's side in px. */
export function Logo({
  size = 28,
  animated = false,
  className,
}: {
  size?: number;
  animated?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center bg-accent-3',
        className,
      )}
      style={{width: size, height: size, borderRadius: Math.round(size * 0.25)}}
    >
      <Mascot size={Math.round(size * 0.72)} animated={animated} />
    </span>
  );
}
