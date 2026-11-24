/**
 * remark-gfm only autolinks web and mail addresses, so a bare `file:///…` URL in a reply stays plain text. This turns
 * them into links, which the Markdown `a` renderer then shows as a FileLink (openable only once found in the project).
 * Nothing is ever autolinked inside code either, so a URL the agent puts in backticks (one carrying a token to copy
 * exactly) is wrapped in a link too, keeping its monospace.
 */

interface Node {
  type: string;
  value?: string;
  url?: string;
  children?: Node[];
}

// Stops at whitespace and the brackets or quotes that usually wrap a URL in prose.
const FILE_URL = /file:\/\/[^\s<>()[\]"'`]+/g;
// Sentence punctuation right after a URL isn't part of it.
const TRAILING = /[.,;:!?]+$/;
// Inline code that is one web or file URL and nothing else.
const CODE_URL = /^(?:https?|file):\/\/[^\s<>"'`]+$/i;

function split(value: string): Node[] | null {
  const out: Node[] = [];
  let last = 0;

  for (const match of value.matchAll(FILE_URL)) {
    const url = match[0].replace(TRAILING, '');
    const start = match.index ?? 0;
    if (start > last) out.push({type: 'text', value: value.slice(last, start)});
    out.push({type: 'link', url, children: [{type: 'text', value: url}]});
    last = start + url.length;
  }

  if (!out.length) return null;
  if (last < value.length) out.push({type: 'text', value: value.slice(last)});

  return out;
}

function walk(node: Node) {
  if (!node.children || node.type === 'link' || node.type === 'linkReference')
    return;
  node.children = node.children.flatMap(child => {
    if (child.type === 'text' && child.value)
      return split(child.value) ?? [child];
    if (child.type === 'inlineCode' && CODE_URL.test(child.value ?? ''))
      return [{type: 'link', url: child.value, children: [child]}];
    walk(child);

    return [child];
  });
}

export function remarkFileLinks() {
  return (tree: Node) => walk(tree);
}
