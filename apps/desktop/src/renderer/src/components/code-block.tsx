import {
  type ComponentProps,
  type CSSProperties,
  memo,
  type ReactNode,
} from 'react';
import {PrismLight as SyntaxHighlighter} from 'react-syntax-highlighter';

import {cn} from '@/lib/utils';

// Registers the grammars the highlighter knows.
import './code-languages';

/**
 * A bordered, scrollable block of monospace text that wraps long lines. The code surface the Changes page, the
 * conflict editor and the terminal share: same background, border, corner and type.
 */
export function CodePre({className, ...props}: ComponentProps<'pre'>) {
  return (
    <pre
      className={cn(
        'max-h-[360px] overflow-auto rounded-(--radius-card) border border-hairline bg-code-bg px-3.5 py-3 type-code whitespace-pre-wrap text-body-strong [word-break:break-word]',
        className,
      )}
      {...props}
    />
  );
}

// Highlighted lines don't wrap, so the line-number gutter stays aligned. The library adds "prismjs" to
// `className`; syntax.css is scoped under it. Tokens are kept inline because some Prism names are also Tailwind
// utilities: a markdown table is `token table`, which Tailwind's `.table` turned into a table box, one token per line.
const Pre = ({
  className,
  children,
}: {
  className?: string;
  children?: ReactNode;
}) => (
  <CodePre
    className={cn(
      'whitespace-pre [word-break:normal] [&_.token]:inline',
      className,
    )}
  >
    {children}
  </CodePre>
);

// The library sets these inline, so they're overridden here rather than in CSS.
const LINE_NUMBER_STYLE: CSSProperties = {
  minWidth: '4ch',
  paddingRight: 'var(--space-4)',
  color: 'var(--color-code-gutter)',
};

/**
 * Syntax-highlighted code. Colours come from the `.token.*` rules in syntax.css, driven by the theme's
 * --syntax-* tokens, not from a bundled Prism theme.
 */
export const CodeBlock = memo(function CodeBlock({
  code,
  language,
  startingLineNumber,
  wrap = false,
  className,
}: {
  code: string;
  language?: string;
  className?: string;
  /** Shows a line-number gutter starting at this number. */
  startingLineNumber?: number;
  /** Wraps long lines instead of scrolling; each line keeps its number on its first row. */
  wrap?: boolean;
}) {
  return (
    <SyntaxHighlighter
      language={language ?? 'text'}
      useInlineStyles={false}
      PreTag={Pre}
      // A token with nowhere to break (a URL, a long flag) still wraps rather than running out of the box.
      className={cn(wrap && '[overflow-wrap:anywhere]', className)}
      codeTagProps={{
        className: `language-${language ?? 'text'} [font:inherit]`,
      }}
      showLineNumbers={startingLineNumber !== undefined}
      startingLineNumber={startingLineNumber}
      lineNumberStyle={LINE_NUMBER_STYLE}
      wrapLines={wrap}
      wrapLongLines={wrap}
    >
      {code}
    </SyntaxHighlighter>
  );
});
