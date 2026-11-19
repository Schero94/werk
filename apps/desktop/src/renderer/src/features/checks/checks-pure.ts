import type {CheckRun, PrThread} from '@n8n-loop/protocol/host-api/checks';

/** "N failing · N pending · N passing", skipping zero parts, for the checks summary line. */
export function checksSummary(checks: readonly CheckRun[]): string {
  const failing = checks.filter(c => c.bucket === 'fail').length;
  const pending = checks.filter(c => c.bucket === 'pending').length;
  const passing = checks.filter(c => c.bucket === 'pass').length;

  return [
    failing > 0 && `${failing} failing`,
    pending > 0 && `${pending} pending`,
    passing > 0 && `${passing} passing`,
  ]
    .filter(Boolean)
    .join(' · ');
}

export const THREAD_FILTERS = ['unresolved', 'resolved', 'all'] as const;
export type ThreadFilter = (typeof THREAD_FILTERS)[number];

/** Whether a review thread passes the Unresolved/Resolved/All filter. */
export function matchesThreadFilter(
  filter: ThreadFilter,
  thread: Pick<PrThread, 'resolved'>,
): boolean {
  if (filter === 'all') return true;

  return filter === 'resolved' ? thread.resolved : !thread.resolved;
}
