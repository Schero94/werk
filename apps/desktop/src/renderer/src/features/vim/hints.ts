import type {
  VimContext,
  VimKeymap,
} from '@n8n-werk/protocol/host-api/vim-keymap';

/** What can follow the keys in `pending`, for the hint: the keys still to press and what they do. */
export function hintsFor(
  keymap: VimKeymap,
  contexts: readonly VimContext[],
  pending: string,
): {keys: string; label: string}[] {
  if (!pending) return [];
  const hints: {keys: string; label: string}[] = [];

  for (const binding of Object.values(keymap)) {
    if (!contexts.includes(binding.when)) continue;

    for (const keys of binding.keys)
      if (keys.startsWith(`${pending} `))
        hints.push({
          keys: keys.slice(pending.length + 1),
          label: binding.label,
        });
  }

  return hints;
}
