import {z} from 'zod';

import type {WorkflowStatusType} from './workflow-status.ts';

/** The connectors whose links can be previewed. */
export type LinkPreviewSource = 'linear' | 'github';

export type LinkPreviewKind = 'issue' | 'pull-request';

/** An issue or pull request from a connected app, in the same shape whatever app it comes from. */
export interface LinkPreviewIssue {
  kind: LinkPreviewKind;
  source: LinkPreviewSource;
  /** The item's key as people write it, e.g. "ENG-123" or "n8n-io/n8n#123". */
  key: string;
  title: string;
  url: string;
  /** `name` is the team's own label ("In Review"), shown as text; `type` is the category behind it, which picks the icon. */
  status?: {name: string; type?: WorkflowStatusType};
  assignee?: string;
  /** Who opened it, where the app says (GitHub). */
  author?: string;
  priority?: string;
  team?: string;
  /** Lines a pull request adds and removes. */
  diff?: {additions: number; deletions: number};
  updatedAt?: number;
}

export type LinkPreview = LinkPreviewIssue;

/**
 * What a preview lookup found. `unsupported` means no card at all: the link isn't one we preview, or its app isn't
 * connected, so the link stays a plain link.
 */
export type LinkPreviewResult =
  | {state: 'ok'; preview: LinkPreview}
  | {state: 'unsupported'}
  | ({state: 'needs-auth'} & LinkPreviewMatch)
  | ({state: 'not-found'} & LinkPreviewMatch)
  | ({state: 'error'; error?: string} & LinkPreviewMatch);

export const LinkPreviewUrl = z.string().url().max(2000);

/**
 * A link one connector can preview: which connector, the key it looks the item up by, and what the link says the item
 * is. The kind is a guess for a GitHub `/issues/` link, which may lead to a pull request.
 */
export interface LinkPreviewMatch {
  source: LinkPreviewSource;
  key: string;
  kind: LinkPreviewKind;
}

type Matcher = (url: URL) => Omit<LinkPreviewMatch, 'source'> | undefined;

// linear.app/<workspace>/issue/<KEY-123>, with or without the title slug after it.
const LINEAR_ISSUE = /^\/[^/]+\/issue\/([a-z][a-z0-9]*-\d+)(?:\/[^/]*)?\/?$/i;

const linearIssue: Matcher = url => {
  if (url.hostname !== 'linear.app') return undefined;
  const key = LINEAR_ISSUE.exec(url.pathname)?.[1]?.toUpperCase();

  return key ? {key, kind: 'issue'} : undefined;
};

// github.com/<owner>/<repo>/issues/<n>, or /pull/<n> with one of its tabs (files, commits, checks) after it.
const GITHUB_ITEM =
  /^\/([a-z\d][a-z\d-]*)\/([\w.-]+)\/(?:issues\/(\d+)|pull\/(\d+)(?:\/(?:files|commits|checks|changes)(?:\/[^/]+)?)?)\/?$/i;

const githubItem: Matcher = url => {
  if (url.hostname !== 'github.com' && url.hostname !== 'www.github.com')
    return undefined;
  const m = GITHUB_ITEM.exec(url.pathname);
  if (!m) return undefined;

  return {
    key: `${m[1]}/${m[2]}#${m[3] ?? m[4]}`,
    kind: m[4] ? 'pull-request' : 'issue',
  };
};

/** One matcher per connector; the host has a resolver for each source here. */
const MATCHERS: Record<LinkPreviewSource, Matcher> = {
  linear: linearIssue,
  github: githubItem,
};

/**
 * The connector that can preview `href`, or undefined. Cheap and synchronous, so the renderer can call it for every
 * link it draws and leave the others untouched.
 */
export function matchLinkPreview(
  href: string | undefined,
): LinkPreviewMatch | undefined {
  if (!href || !href.startsWith('https://')) return undefined;
  let url: URL;

  try {
    url = new URL(href);
  } catch {
    return undefined;
  }

  for (const [source, match] of Object.entries(MATCHERS)) {
    const found = match(url);
    if (found) return {source: source as LinkPreviewSource, ...found};
  }

  return undefined;
}
