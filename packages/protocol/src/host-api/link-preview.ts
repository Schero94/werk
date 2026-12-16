import {z} from 'zod';

import type {TodoStatusType} from './todos.ts';

/** The connectors whose links can be previewed. */
export type LinkPreviewSource = 'linear';

/** An issue (or ticket) from a connected app, in the same shape whatever app it comes from. */
export interface LinkPreviewIssue {
  kind: 'issue';
  source: LinkPreviewSource;
  /** The issue's key as people write it, e.g. "ENG-123". */
  key: string;
  title: string;
  url: string;
  /**
   * `name` is the team's own label ("In Review"), shown as text. `type` is the fixed category behind it, which picks
   * the status icon. It reuses Tasks' categories so the card draws the same icon as Tasks does, and so other apps map
   * into the same five.
   */
  status?: {name: string; type?: TodoStatusType};
  assignee?: string;
  priority?: string;
  team?: string;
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
  | {state: 'needs-auth'; source: LinkPreviewSource; key: string}
  | {state: 'not-found'; source: LinkPreviewSource; key: string}
  | {state: 'error'; source: LinkPreviewSource; key: string; error?: string};

export const LinkPreviewUrl = z.string().url().max(2000);

/** A link one connector can preview: which connector, and the key it looks the item up by. */
export interface LinkPreviewMatch {
  source: LinkPreviewSource;
  key: string;
}

// linear.app/<workspace>/issue/<KEY-123>, with or without the title slug after it.
const LINEAR_ISSUE = /^\/[^/]+\/issue\/([a-z][a-z0-9]*-\d+)(?:\/[^/]*)?\/?$/i;

function linearIssue(url: URL): string | undefined {
  if (url.hostname !== 'linear.app') return undefined;

  return LINEAR_ISSUE.exec(url.pathname)?.[1]?.toUpperCase();
}

/** One matcher per connector; the host has a resolver for each source here. */
const MATCHERS: Record<LinkPreviewSource, (url: URL) => string | undefined> = {
  linear: linearIssue,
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
    const key = match(url);
    if (key) return {source: source as LinkPreviewSource, key};
  }

  return undefined;
}
