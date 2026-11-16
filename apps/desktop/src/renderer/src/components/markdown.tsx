import {createElement, type JSX, memo} from 'react';
import ReactMarkdown, {type Components, type ExtraProps} from 'react-markdown';
import remarkGfm from 'remark-gfm';

import {cn} from '@/lib/utils';

import {CodeBlock, languageFor} from './code-block';
import {CopyButton} from './copy-button';
import {FileLink, hrefPath, looksLikePath} from './file-link';
import {endsInOpenFence, markdownBlocks} from './markdown-blocks';
import {remarkFileLinks} from './remark-file-links';

/** Renders `tag` with `classes`, keeping any class react-markdown adds (task lists, footnotes). */
function styled<T extends keyof JSX.IntrinsicElements>(
  tag: T,
  classes: string,
) {
  return ({
    node: _node,
    className,
    ...props
  }: JSX.IntrinsicElements[T] & ExtraProps) =>
    createElement(tag, {...props, className: cn(classes, className)});
}

const BLOCK = 'mb-3';
const HEADING = 'mt-6 mb-2 type-h3 text-ink';
const LIST = cn(BLOCK, 'pl-[22px] [li>&]:mt-[3px] [li>&]:mb-0');
const CELL = 'border-b border-hairline-soft px-3 py-1.5 text-left';

/** Inline code, or a fenced block; `highlight` false leaves the block unhighlighted, for one still being streamed. */
function renderCode(
  {
    node: _node,
    className,
    children,
    ...props
  }: JSX.IntrinsicElements['code'] & ExtraProps,
  highlight: boolean,
) {
  const text = String(children ?? '');
  const tag = /language-([\w+-]+)/.exec(className ?? '')?.[1];

  // Fenced blocks always end in a newline; inline code never contains one.
  if (!tag && !text.includes('\n')) {
    const code = (
      <code
        className={cn(
          'rounded-(--radius-xs) bg-surface-card px-[5px] py-px font-mono text-[0.86em] text-ink',
          className,
        )}
        {...props}
      >
        {children}
      </code>
    );

    // A file path the agent mentions can be opened, once it's found in the project.
    if (!looksLikePath(text)) return code;

    return (
      <FileLink
        path={text}
        fallback={code}
        className="rounded-(--radius-xs) hover:[&>code]:bg-surface-strong"
      >
        {code}
      </FileLink>
    );
  }

  const block = text.replace(/\n$/, '');

  return (
    <div className={cn('group/code relative', BLOCK)}>
      <CodeBlock
        code={block}
        language={highlight ? languageFor(tag) : undefined}
      />
      <CopyButton
        text={block}
        label="Copy"
        className="absolute top-2 right-2 bg-code-bg group-hover/code:opacity-100"
      />
    </div>
  );
}

const components: Components = {
  // Opening in a new window routes the link through the main process, which hands it to the system browser.
  // A link to a local file gets the file menu instead; one that isn't in the project is left as plain text.
  a: ({node: _node, className, ...props}) => {
    const path = hrefPath(props.href);

    if (path) {
      return (
        <FileLink
          path={path}
          fallback={<span className={className}>{props.children}</span>}
          className="text-ink"
        >
          {props.children}
        </FileLink>
      );
    }

    return (
      <a
        className={cn(
          'text-ink underline decoration-link-underline underline-offset-3 hover:decoration-current',
          className,
        )}
        {...props}
        target="_blank"
        rel="noreferrer"
      />
    );
  },
  // Fenced blocks render their own <pre> in CodeBlock.
  pre: ({children}) => <>{children}</>,
  code: props => renderCode(props, true),
  p: styled('p', BLOCK),
  // Tailwind's preflight strips list markers, so they're set here; task lists keep their checkboxes instead.
  ul: styled(
    'ul',
    cn(LIST, 'list-disc [li>&]:list-[circle] [&.contains-task-list]:list-none'),
  ),
  ol: styled('ol', cn(LIST, 'list-decimal')),
  li: styled('li', 'my-[3px] marker:text-muted-ink'),
  blockquote: styled(
    'blockquote',
    cn(BLOCK, 'border-l-3 border-hairline pl-3 text-body'),
  ),
  hr: styled('hr', 'my-4 border-t border-hairline'),
  // type-h3 sorts after text-[…] utilities, so the larger sizes go through its size variable.
  h1: styled('h1', cn(HEADING, '[--text-h3-size:19px]')),
  h2: styled('h2', cn(HEADING, '[--text-h3-size:17px]')),
  h3: styled('h3', HEADING),
  h4: styled('h4', HEADING),
  strong: styled('strong', 'font-semibold text-ink'),
  table: ({node: _node, className, ...props}) => (
    <div className={cn(BLOCK, 'overflow-x-auto')}>
      <table
        className={cn('border-collapse text-[13.5px]', className)}
        {...props}
      />
    </div>
  ),
  th: styled('th', cn(CELL, 'border-hairline font-semibold text-ink')),
  td: styled('td', CELL),
};

/** The same, but fenced code isn't highlighted: for a code block still being streamed, which changes every token. */
const plainComponents: Components = {
  ...components,
  code: props => renderCode(props, false),
};

const plugins = [remarkGfm, remarkFileLinks];

/** One top-level block; unchanged blocks skip parsing and highlighting while the reply streams. */
const MarkdownBlock = memo(function MarkdownBlock({
  text,
  plainCode,
}: {
  text: string;
  plainCode?: boolean;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={plugins}
      components={plainCode ? plainComponents : components}
    >
      {text}
    </ReactMarkdown>
  );
});

/** `streaming`: the text is still being written, so a code block it ends in is highlighted only once it closes. */
export const Markdown = memo(function Markdown({
  text,
  streaming,
}: {
  text: string;
  streaming?: boolean;
}) {
  const blocks = markdownBlocks(text);
  const last = blocks.length - 1;
  const plainLast = streaming && last >= 0 && endsInOpenFence(blocks[last]!);

  // react-markdown renders no wrapper, so the blocks' elements are this div's children as before.
  return (
    <div className="[&>:first-child]:mt-0 [&>:last-child]:mb-0">
      {blocks.map((block, i) => (
        <MarkdownBlock
          key={i}
          text={block}
          plainCode={plainLast && i === last}
        />
      ))}
    </div>
  );
});
