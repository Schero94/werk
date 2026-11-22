import {BotInput} from '@n8n-loop/protocol/host-api/bots';

/**
 * Which Inbox, Automations or Bots page is open, or null for none. `edit` with a null id is a new automation, started
 * from `idea` (an index into IDEAS) when one was picked. `bot` with a null id is a new bot, filled in from `draft` when
 * Loop proposed one from the user's description of the job.
 */
export type HubView =
  | {page: 'inbox'}
  | {page: 'automations'}
  | {page: 'automation'; id: string}
  | {page: 'edit'; id: string | null; idea?: number}
  | {page: 'bots'}
  | {page: 'bot'; id: string | null; draft?: BotInput};

/** Whether the page belongs to Bots, whose column lists the bots. */
export const isBotsPage = (v: HubView | null): boolean =>
  v?.page === 'bots' || v?.page === 'bot';

export function isHubView(v: unknown): v is HubView | null {
  if (v === null) return true;
  if (typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;

  switch (o.page) {
    case 'inbox':
    case 'automations':
    case 'bots':
      return true;
    case 'automation':
      return typeof o.id === 'string';
    case 'bot':
      return (
        (o.id === null || typeof o.id === 'string') &&
        (o.draft === undefined || BotInput.safeParse(o.draft).success)
      );
    case 'edit':
      return (
        (o.id === null || typeof o.id === 'string') &&
        (o.idea === undefined || typeof o.idea === 'number')
      );
    default:
      return false;
  }
}
