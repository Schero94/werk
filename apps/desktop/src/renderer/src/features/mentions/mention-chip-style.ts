import type {CSSProperties} from 'react';

import {botColor} from '@/features/bots/bot-palette';

import {type Mention, targetId} from './mention';
import type {MentionDirectory} from './mention-directory';

/** The thing a mention names, from the directory; undefined once it's gone (a deleted bot, a removed app). */
export function lookup(m: Mention, dir: MentionDirectory) {
  const id = targetId(m.target);

  switch (m.kind) {
    case 'bot':
      return {bot: dir.bots.find(b => b.id === id)};
    case 'project':
      return {project: dir.projects.find(p => p.id === id)};
    case 'app':
      return {app: dir.apps.find(a => a.name === id)};
    default:
      return {};
  }
}

/**
 * The chip's look, in the box and in a sent message alike: a neutral token, not a link's blue (it opens nothing). A
 * firmer fill and a hairline edge keep it apart from the bubble or box it sits on. A bot's is washed with its own
 * colour instead (chipStyle).
 */
export const chipClass =
  'mx-px inline cursor-default rounded-[6px] box-decoration-clone bg-ink/10 py-px pr-1.5 pl-1 align-baseline font-medium whitespace-nowrap text-ink shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-ink)_14%,transparent)] selection:bg-transparent data-selected:bg-(--color-selection)!';

export function chipStyle(m: Mention, dir: MentionDirectory): CSSProperties {
  const bot = m.kind === 'bot' ? lookup(m, dir).bot : undefined;
  if (!bot) return {};

  return {
    background: `color-mix(in srgb, ${botColor(bot.face)} 32%, transparent)`,
    color: 'var(--color-ink)',
  };
}

/** What hovering the chip says: a file's whole path, else what kind of thing it is. */
export const chipTitle = (m: Mention): string =>
  m.kind === 'file' || m.kind === 'folder'
    ? m.target
    : `${m.label} · ${m.kind}`;

/** A folder reads as one: `bots/`. */
export const chipLabel = (m: Mention): string =>
  m.kind === 'folder' ? `${m.label}/` : m.label;
