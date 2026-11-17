import {
  type ComponentProps,
  type CSSProperties,
  memo,
  type ReactNode,
} from 'react';
import {PrismLight as SyntaxHighlighter} from 'react-syntax-highlighter';
import bash from 'react-syntax-highlighter/dist/esm/languages/prism/bash';
import css from 'react-syntax-highlighter/dist/esm/languages/prism/css';
import diff from 'react-syntax-highlighter/dist/esm/languages/prism/diff';
import go from 'react-syntax-highlighter/dist/esm/languages/prism/go';
import java from 'react-syntax-highlighter/dist/esm/languages/prism/java';
import javascript from 'react-syntax-highlighter/dist/esm/languages/prism/javascript';
import json from 'react-syntax-highlighter/dist/esm/languages/prism/json';
import jsx from 'react-syntax-highlighter/dist/esm/languages/prism/jsx';
import markdown from 'react-syntax-highlighter/dist/esm/languages/prism/markdown';
import markup from 'react-syntax-highlighter/dist/esm/languages/prism/markup';
import python from 'react-syntax-highlighter/dist/esm/languages/prism/python';
import rust from 'react-syntax-highlighter/dist/esm/languages/prism/rust';
import sql from 'react-syntax-highlighter/dist/esm/languages/prism/sql';
import swift from 'react-syntax-highlighter/dist/esm/languages/prism/swift';
import toml from 'react-syntax-highlighter/dist/esm/languages/prism/toml';
import tsx from 'react-syntax-highlighter/dist/esm/languages/prism/tsx';
import typescript from 'react-syntax-highlighter/dist/esm/languages/prism/typescript';
import yaml from 'react-syntax-highlighter/dist/esm/languages/prism/yaml';

import {cn} from '@/lib/utils';

const LANGUAGES = {
  bash,
  css,
  diff,
  go,
  java,
  javascript,
  json,
  jsx,
  markdown,
  markup,
  python,
  rust,
  sql,
  swift,
  toml,
  tsx,
  typescript,
  yaml,
};

for (const [name, grammar] of Object.entries(LANGUAGES))
  SyntaxHighlighter.registerLanguage(name, grammar);

const ALIASES: Record<string, keyof typeof LANGUAGES> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  console: 'bash',
  py: 'python',
  rs: 'rust',
  md: 'markdown',
  mdx: 'markdown',
  html: 'markup',
  xml: 'markup',
  svg: 'markup',
  yml: 'yaml',
  jsonc: 'json',
  json5: 'json',
  patch: 'diff',
};

/** Maps a fence tag ("ts") or file path ("src/app.tsx") to a registered grammar, if any. */
export function languageFor(tagOrPath: string | undefined): string | undefined {
  if (!tagOrPath) return undefined;
  const key = (
    tagOrPath.includes('.') || tagOrPath.includes('/')
      ? tagOrPath.split('.').pop()
      : tagOrPath
  )?.toLowerCase();

  if (!key) return undefined;
  if (key in LANGUAGES) return key;

  return ALIASES[key];
}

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
      className={className}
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
