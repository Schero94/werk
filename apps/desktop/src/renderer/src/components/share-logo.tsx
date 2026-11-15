import {cn} from '@/lib/utils';

/**
 * The old Roku logo, the bunny on the accent tile it had in the sidebar (the n8n pink), shown in the
 * sidebar when the dev build's branding is set to Share. `size` is the tile's side in px.
 */
export function ShareLogo({
  size = 28,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      role="img"
      aria-label="Roku"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={cn('shrink-0', className)}
    >
      <rect width="64" height="64" rx="16" fill="var(--color-accent-3)" />
      <g transform="translate(32 32.5) scale(0.72) translate(-32 -32.5)">
        <path
          d="M19.5 19 C15.5 15.5 13.5 10 16.2 7.4 C19 4.8 24.6 9.4 28.3 14.4 Q32 13.4 35.7 14.4 C39.4 9.4 45 4.8 47.8 7.4 C50.5 10 48.5 15.5 44.5 19 C53 25 56 34 56 43 C56 54 46 59 32 59 C18 59 8 54 8 43 C8 34 11 25 19 19 Z"
          fill="#ffffff"
          stroke="#6f6380"
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
        <ellipse
          cx="19.4"
          cy="11.6"
          rx="1.9"
          ry="3"
          transform="rotate(-38 19.4 11.6)"
          fill="#cbb6ff"
          opacity="0.8"
        />
        <ellipse
          cx="44.6"
          cy="11.6"
          rx="1.9"
          ry="3"
          transform="rotate(38 44.6 11.6)"
          fill="#cbb6ff"
          opacity="0.8"
        />
        <path
          d="M52 39 C54 47 51 54 41 56 C48.5 51 51 46 52 39 Z"
          fill="#e9e4f2"
        />
        <ellipse cx="25" cy="35" rx="2.6" ry="3.3" fill="#2b2622" />
        <ellipse cx="39" cy="35" rx="2.6" ry="3.3" fill="#2b2622" />
        <circle cx="25.8" cy="34" r="0.9" fill="#ffffff" />
        <circle cx="39.8" cy="34" r="0.9" fill="#ffffff" />
        <path
          d="M30 39.5 Q32 41.5 34 39.5"
          fill="none"
          stroke="#2b2622"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}
