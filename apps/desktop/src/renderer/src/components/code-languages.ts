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

/** The grammars code blocks highlight, registered on the shared highlighter when this module loads. */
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
