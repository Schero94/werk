/**
 * The n8n symbol (from https://guidelines.n8n.design, logo/symbol/n8n-symbol-accent.svg), shown where
 * the app used to show its mascot: empty states, the home page and while the agent works.
 * The static artwork is also kept in `assets/logo.svg`; keep the two in sync.
 */

const N8N_SYMBOL =
  'M48 96C52.5 96 54 94.5 54 90V78C54 60 60 54 78 54H90C108 54 114 60 114 78V90C114 94.5 115.5 96 120 96C124.5 96 126 94.5 126 90V78C126 60 132 54 150 54H162C180 54 186 60 186 78V90C186 94.5 187.5 96 192 96C196.5 96 198 94.5 198 90V78C198 60 204 54 222 54H234C238.5 54 240 52.5 240 48C240 43.5 238.5 42 234 42H222C204 42 198 36 198 18V6C198 1.5 196.5 0 192 0C187.5 0 186 1.5 186 6V18C186 36 180 42 162 42H150C132 42 126 36 126 18V6C126 1.5 124.5 0 120 0C115.5 0 114 1.5 114 6V18C114 36 108 42 90 42H78C60 42 54 36 54 18V6C54 1.5 52.5 0 48 0C43.5 0 42 1.5 42 6V18C42 36 36 42 18 42H6C1.5 42 0 43.5 0 48C0 52.5 1.5 54 6 54H18C36 54 42 60 42 78V90C42 94.5 43.5 96 48 96Z';

/** The n8n accent pink. */
const ACCENT = '#FF91AC';

/**
 * How the symbol is shown in a given place.
 * - default: full colour.
 * - sleepy: faded, for quiet, empty places.
 * - worried: faded, for errors.
 * - thinking: the brand's logo action on loop (see `.n8n-logo-action` in theme.css), for while the agent works.
 */
export type MascotExpression = 'default' | 'sleepy' | 'worried' | 'thinking';

export function Mascot({
  size = 56,
  animated = true,
  expression = 'default',
  className = '',
}: {
  size?: number;
  animated?: boolean;
  expression?: MascotExpression;
  className?: string;
}) {
  const faded = expression === 'sleepy' || expression === 'worried';
  if (expression === 'thinking')
    return (
      <span
        aria-hidden="true"
        className={`n8n-logo-action ${className}`}
        style={{width: size, height: size * 0.4}}
      >
        {/* The faint outline left behind while the symbol is erased. */}
        <svg viewBox="0 0 240 96" opacity={0.18}>
          <path
            d="M6 48H234M48 6V90M120 6V90M192 6V90"
            stroke={ACCENT}
            strokeWidth={4}
            strokeLinecap="round"
            fill="none"
          />
        </svg>
        <span className="solid">
          {/* The bar the nodes sit on, drawn in from the left. */}
          <span className="bar">
            <svg viewBox="0 0 240 96">
              <rect x="0" y="42" width="240" height="12" rx="6" fill={ACCENT} />
            </svg>
          </span>
          {/* Each node is its slice of the real symbol, so its curves match the logo. */}
          <span className="node n1">
            <Symbol />
          </span>
          <span className="node n2">
            <Symbol />
          </span>
          <span className="node n3">
            <Symbol />
          </span>
        </span>
      </span>
    );

  return (
    <svg
      viewBox="0 0 240 96"
      width={size}
      height={size * 0.4}
      aria-hidden="true"
      className={`mascot ${animated ? 'animate-[mascot-float_3.6s_ease-in-out_infinite]' : ''} ${className}`}
      style={faded ? {opacity: 0.45} : undefined}
    >
      <path d={N8N_SYMBOL} fill={ACCENT} />
    </svg>
  );
}

function Symbol() {
  return (
    <svg viewBox="0 0 240 96">
      <path d={N8N_SYMBOL} fill={ACCENT} />
    </svg>
  );
}
