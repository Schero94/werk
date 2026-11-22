import {Badge} from '@/components/ui/badge';

import type {RunState} from './run-format';

/** "Needs you" and "Failed" as the app's badges; other states need no tag. */
export function RunBadge({state}: {state: RunState}) {
  if (state === 'waiting') return <Badge variant="warning">Needs you</Badge>;
  if (state === 'failed') return <Badge variant="destructive">Failed</Badge>;

  return null;
}
