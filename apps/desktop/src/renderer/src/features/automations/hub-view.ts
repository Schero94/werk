/**
 * Which Inbox or Automations page is open, or null for neither. `edit` with a null id is a new automation, started
 * from `idea` (an index into IDEAS) when one was picked.
 */
export type HubView =
  | {page: 'inbox'}
  | {page: 'automations'}
  | {page: 'automation'; id: string}
  | {page: 'edit'; id: string | null; idea?: number};

export function isHubView(v: unknown): v is HubView | null {
  if (v === null) return true;
  if (typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;

  switch (o.page) {
    case 'inbox':
    case 'automations':
      return true;
    case 'automation':
      return typeof o.id === 'string';
    case 'edit':
      return (
        (o.id === null || typeof o.id === 'string') &&
        (o.idea === undefined || typeof o.idea === 'number')
      );
    default:
      return false;
  }
}
